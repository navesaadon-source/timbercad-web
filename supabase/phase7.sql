-- TimberCad – phase 7: iMOS job names <database>_<order number>
-- iMOS can't take "#" or Hebrew in an order name. Each client has the name of its iMOS database
-- (several clients can share one machine database); a new order gets job_name = <imos_db>_<order_no>,
-- e.g. cosmec_1098. Clients without a database name keep the old default (the project name).

alter table public.profiles add column if not exists imos_db text not null default '';

create or replace function public.orders_defaults() returns trigger language plpgsql
security definer set search_path = public as $$
declare v_db text;
begin
  if coalesce(new.job_name, '') = '' then
    select nullif(trim(imos_db), '') into v_db from public.profiles where id = new.user_id;
    new.job_name := case when v_db is not null then v_db || '_' || new.order_no
                         else regexp_replace(trim(new.project_name), '[\\/:*?"<>|]+', ' ', 'g') end;
  end if;
  return new;
end $$;

-- clients may not change their iMOS database name
create or replace function public.profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.role is distinct from old.role or new.notes is distinct from old.notes or new.auto_folders is distinct from old.auto_folders
     or new.drive_folder is distinct from old.drive_folder or new.email is distinct from old.email
     or new.status is distinct from old.status or new.imos_db is distinct from old.imos_db then
    raise exception 'Not allowed to change this field';
  end if;
  return new;
end $$;
