-- One record per logical iOS education notification (not per missing course).
create table public.worker_education_notification_events (
  employee_id uuid not null references public.employees(id) on delete cascade,
  event_key text not null,
  status text not null check (status in ('reserved', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  primary key (employee_id, event_key)
);
create index worker_education_notification_events_unread_idx
  on public.worker_education_notification_events(employee_id)
  where read_at is null and status in ('reserved', 'sent');

alter table public.worker_education_notification_events enable row level security;
revoke all on public.worker_education_notification_events from public, anon, authenticated;
grant select, insert, update on public.worker_education_notification_events to service_role;

create function public.update_worker_education_badge(
  p_employee_id uuid, p_operation text, p_event_key text default null
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  unread_count integer;
begin
  if p_employee_id is null or p_operation is null
    or p_operation not in ('reserve', 'sent', 'failed', 'read')
    or (p_operation <> 'read' and (p_event_key is null or length(p_event_key) not between 1 and 150)) then
    raise exception 'Invalid education badge operation' using errcode = '22023';
  end if;

  -- Serialize state transitions per employee across server instances.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_employee_id::text, 0));

  if p_operation = 'reserve' then
    insert into public.worker_education_notification_events(employee_id, event_key, status)
    values (p_employee_id, p_event_key, 'reserved')
    on conflict (employee_id, event_key) do update
      set status = 'reserved', read_at = null, created_at = now()
      where worker_education_notification_events.status = 'failed';
  elsif p_operation = 'sent' then
    update public.worker_education_notification_events set status = 'sent'
      where employee_id = p_employee_id and event_key = p_event_key;
  elsif p_operation = 'failed' then
    -- A retry failing after the original was accepted must not remove that alert.
    update public.worker_education_notification_events set status = 'failed'
      where employee_id = p_employee_id and event_key = p_event_key and status = 'reserved';
  else
    update public.worker_education_notification_events set read_at = now()
      where employee_id = p_employee_id and read_at is null and status in ('reserved', 'sent');
  end if;

  select count(*)::integer into unread_count from public.worker_education_notification_events
    where employee_id = p_employee_id and read_at is null and status in ('reserved', 'sent');
  return unread_count;
end;
$$;

revoke all on function public.update_worker_education_badge(uuid, text, text) from public, anon, authenticated;
grant execute on function public.update_worker_education_badge(uuid, text, text) to service_role;
