-- TimberCad – phase 9: a second e-mail per client for the machine operator
-- The operator signs in with his own e-mail and sees the shop's orders and work centers, read-only:
-- no new orders, no edits, no freeze/cancel, no files.

alter table public.profiles add column if not exists operator_email text not null default '';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'client', 'operator'));

-- the clients (normally one) whose operator is the signed-in user
create or replace function public.operator_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select c.id from public.profiles c, public.profiles me
  where me.id = auth.uid() and me.role = 'operator' and me.status = 'approved'
    and c.role = 'client' and c.status = 'approved'
    and c.operator_email <> '' and lower(c.operator_email) = lower(me.email)
$$;

-- an operator's first sign-in: approved operator, no sign-up form
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_admin boolean; v_op boolean;
begin
  v_admin := exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email));
  v_op := not v_admin and exists (select 1 from public.profiles c where c.role = 'client' and c.operator_email <> ''
                                  and lower(c.operator_email) = lower(new.email));
  insert into public.profiles (id, email, full_name, role, status)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
    case when v_admin then 'admin' when v_op then 'operator' else 'client' end,
    case when v_admin or v_op then 'approved' else 'pending' end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- the admin adds an operator e-mail that already signed in (e.g. waiting as a new sign-up): make it the operator
create or replace function public.profiles_operator_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.operator_email <> '' and new.operator_email is distinct from old.operator_email then
    update public.profiles p set role = 'operator', status = 'approved'
    where lower(p.email) = lower(new.operator_email) and p.id <> new.id and p.role = 'client'
      and not exists (select 1 from public.orders o where o.user_id = p.id and not o.is_sample);
  end if;
  return new;
end $$;
drop trigger if exists profiles_operator_trg on public.profiles;
create trigger profiles_operator_trg after update of operator_email on public.profiles
  for each row execute function public.profiles_operator_link();

-- clients may not set operator e-mails themselves
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.role is distinct from old.role or new.notes is distinct from old.notes or new.auto_folders is distinct from old.auto_folders
     or new.drive_folder is distinct from old.drive_folder or new.email is distinct from old.email
     or new.status is distinct from old.status or new.imos_db is distinct from old.imos_db
     or new.operator_email is distinct from old.operator_email then
    raise exception 'Not allowed to change this field';
  end if;
  return new;
end $$;

-- read: own orders, the operator's shop orders; only a client opens orders
drop policy if exists "orders read" on public.orders;
create policy "orders read" on public.orders for select to authenticated
  using ((user_id = auth.uid() and public.is_approved()) or user_id in (select public.operator_clients()) or public.is_admin());
drop policy if exists "orders insert" on public.orders;
create policy "orders insert" on public.orders for insert to authenticated
  with check ((user_id = auth.uid() and status = 'submitted' and public.is_approved()
               and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'client')) or public.is_admin());
drop policy if exists "events read" on public.order_events;
create policy "events read" on public.order_events for select to authenticated
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id
         and (o.user_id = auth.uid() or o.user_id in (select public.operator_clients()))));
drop policy if exists "operator reads client" on public.profiles;
create policy "operator reads client" on public.profiles for select to authenticated
  using (id in (select public.operator_clients()));
drop policy if exists "files read" on storage.objects;
create policy "files read" on storage.objects for select to authenticated
  using (bucket_id in ('project-files', 'hubs') and ((storage.foldername(name))[1] = auth.uid()::text
         or (storage.foldername(name))[1] in (select public.operator_clients()::text) or public.is_admin()));
