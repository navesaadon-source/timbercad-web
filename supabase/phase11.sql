-- Phase 11: status "approval" (מחכה לאישור): TimberCad prepared a plan, the client approves it (-> production).
-- The client gets an e-mail when an order is set to approval; the admin is told when the client approves.
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('submitted','approval','production','frozen','done','billing','billed','cancelled'));

create or replace function public.orders_client_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then
    if new.status = 'frozen' and old.status is distinct from 'frozen' then new.frozen_at := now(); end if;
    return new;
  end if;
  if new.user_id is distinct from old.user_id or new.admin_notes is distinct from old.admin_notes
     or new.sheets_count is distinct from old.sheets_count or new.hub_path is distinct from old.hub_path
     or new.job_name is distinct from old.job_name or new.order_no is distinct from old.order_no
     or new.hidden is distinct from old.hidden then
    raise exception 'Not allowed to change this field';
  end if;
  if old.status = 'submitted' then
    if new.status not in ('submitted','cancelled') then raise exception 'Not allowed to change status'; end if;
    return new;
  end if;
  -- outside "submitted": only the status may change, and only freeze / resume
  if (new.project_name, new.hardware, new.carcass, new.fronts, new.notes, new.attachments)
     is distinct from (old.project_name, old.hardware, old.carcass, old.fronts, old.notes, old.attachments) then
    raise exception 'The order is in production and can no longer be edited';
  end if;
  if old.status = 'approval' and new.status = 'production' then return new; end if;   -- client approved the plan
  if old.status = 'production' and new.status = 'frozen' then new.frozen_at := now(); return new; end if;
  if old.status = 'frozen' and new.status = 'production' then return new; end if;
  if new.status = old.status then return new; end if;
  raise exception 'Not allowed to change status';
end $$;

create or replace function public.orders_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_client jsonb; v_kind text; v_client_action boolean;
begin
  v_client_action := auth.uid() is not null and not public.is_admin();
  select to_jsonb(p) - 'defaults' - 'notes' into v_client from public.profiles p where p.id = new.user_id;
  if tg_op = 'INSERT' then
    insert into public.order_events (order_id, actor_id, kind, to_status, note, created_at)
      values (new.id, auth.uid(), 'created', new.status,
              case when new.legacy_id is not null then 'יובא מהמערכת הקודמת' end, new.created_at);
    if v_client_action then
      perform public.notify(jsonb_build_object('type', 'order_created', 'order', to_jsonb(new), 'client', v_client));
    end if;
    return new;
  end if;
  if new.hub_path is not null and old.hub_path is null then
    insert into public.order_events (order_id, actor_id, kind, note) values (new.id, auth.uid(), 'hub_ready', new.sheets_count::text);
  end if;
  if new.status is distinct from old.status then
    v_kind := case when new.status = 'frozen' then 'frozen'
                   when old.status = 'frozen' then 'unfrozen' else 'status' end;
    insert into public.order_events (order_id, actor_id, kind, from_status, to_status)
      values (new.id, auth.uid(), v_kind, old.status, new.status);
    if v_kind in ('frozen', 'unfrozen') and v_client_action then
      perform public.notify(jsonb_build_object('type', 'order_' || v_kind, 'order', to_jsonb(new), 'client', v_client));
    end if;
    if new.status = 'approval' then                       -- the plan is ready: ask the client to approve it
      perform public.notify(jsonb_build_object('type', 'approval_request', 'order', to_jsonb(new), 'client', v_client));
    elsif old.status = 'approval' and new.status = 'production' and v_client_action then
      perform public.notify(jsonb_build_object('type', 'order_approved', 'order', to_jsonb(new), 'client', v_client));
    end if;
  elsif (new.project_name, new.hardware, new.carcass, new.fronts, new.notes, new.attachments)
        is distinct from (old.project_name, old.hardware, old.carcass, old.fronts, old.notes, old.attachments) then
    insert into public.order_events (order_id, actor_id, kind) values (new.id, auth.uid(), 'edited');
  end if;
  return new;
end $$;
