-- Cancel attendance-triggered reminders when actual clock-out is recorded.
-- Scheduled outtime is not actual checkout; work_outtime is.
create or replace function public.schedule_education_reminder_job()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and old.work_intime is not distinct from new.work_intime
    and old.work_outtime is not distinct from new.work_outtime
    and old.work_date is not distinct from new.work_date
    and old.employee_id is not distinct from new.employee_id then return new;
  end if;
  if new.work_intime is null or new.work_outtime is not null
    or public.missing_education_count(new.employee_id, new.work_date) = 0 then
    update public.education_reminder_jobs
    set status = 'cancelled', locked_until = null, finished_at = now(), updated_at = now()
    where work_record_id = new.id and status in ('pending', 'processing', 'failed');
    return new;
  end if;
  insert into public.education_reminder_jobs (
    work_record_id, employee_id, work_date, due_at, status, attempts,
    next_attempt_at, locked_until, sent_at, finished_at, last_error, updated_at
  ) values (
    new.id, new.employee_id, new.work_date,
    new.work_intime + make_interval(mins => public.education_reminder_delay_minutes()),
    'pending', 0, now(), null, null, null, null, now()
  )
  on conflict (work_record_id) do update
  set employee_id = excluded.employee_id, work_date = excluded.work_date,
      due_at = excluded.due_at, status = 'pending', attempts = 0,
      next_attempt_at = now(), locked_until = null, sent_at = null,
      finished_at = null, last_error = null, updated_at = now()
  where public.education_reminder_jobs.status in ('pending', 'processing', 'failed', 'cancelled');
  return new;
end;
$$;


drop trigger if exists work_record_schedule_education_reminder_update on public.work_record;
create trigger work_record_schedule_education_reminder_update
after update of work_intime, work_outtime, work_date, employee_id on public.work_record
for each row execute function public.schedule_education_reminder_job();

-- Cancel existing unsent reminders for closed attendance records.
update public.education_reminder_jobs j
set status = 'cancelled', locked_until = null, finished_at = now(), updated_at = now()
from public.work_record w
where w.id = j.work_record_id and (w.work_intime is null or w.work_outtime is not null)
  and j.status in ('pending', 'processing', 'failed');

-- Only register manual reminders for an open attendance record.
create or replace function public.register_daily_education_reminders(p_work_date date, p_employee_ids uuid[])
returns table(registered_count integer, delay_minutes integer)
language plpgsql security invoker set search_path = ''
as $$
declare
  v_delay integer := public.education_reminder_delay_minutes();
  v_now timestamptz := now();
  v_start timestamptz;
  v_end timestamptz;
  v_count integer;
begin
  if p_work_date is null or p_work_date <> (v_now at time zone 'Asia/Seoul')::date then
    raise exception '근무일을 오늘로 조회한 후 교육알림 처리해주세요.';
  end if;
  v_start := p_work_date::timestamp at time zone 'Asia/Seoul';
  v_end := (p_work_date + 1)::timestamp at time zone 'Asia/Seoul';
  with open_records as materialized (
    -- Lock the attendance rows so a concurrent checkout cannot leave a new pending job.
    select w.id, w.employee_id, w.work_date, w.work_intime from public.work_record w
    where w.employee_id = any(p_employee_ids) and w.work_intime is not null and w.work_outtime is null
      and ((w.work_intime >= v_start and w.work_intime < v_end)
        or (w.outtime >= v_start and w.outtime < v_end))
      and public.missing_education_count(w.employee_id, p_work_date) > 0
    order by w.id
    for update of w
  ), targets as (
    select distinct on (w.employee_id) w.id, w.employee_id from open_records w
    order by w.employee_id, (w.work_date = p_work_date) desc, w.work_intime desc, w.id
  ), registered as (
    insert into public.education_reminder_jobs (
      work_record_id, employee_id, work_date, due_at, status, attempts,
      next_attempt_at, locked_until, sent_at, finished_at, last_error, updated_at
    )
    select id, employee_id, p_work_date, v_now + make_interval(mins => v_delay),
      'pending', 0, v_now, null, null, null, null, v_now from targets
    on conflict (work_record_id) do update
    set employee_id = excluded.employee_id, work_date = excluded.work_date,
        due_at = excluded.due_at, status = 'pending', attempts = 0,
        next_attempt_at = excluded.next_attempt_at, locked_until = null,
        sent_at = null, finished_at = null, last_error = null, updated_at = excluded.updated_at
    where public.education_reminder_jobs.status <> 'processing'
    returning work_record_id
  ) select count(*)::integer into v_count from registered;
  return query select v_count, v_delay;
end;
$$;


-- Never claim a reminder for a closed attendance record, even if a stale job exists.
create or replace function public.claim_due_education_reminder_jobs(p_batch_size integer default 50)
returns table (
  work_record_id uuid,
  employee_id uuid,
  work_date date,
  due_at timestamptz,
  attempts integer
)
language sql
security invoker
set search_path = ''
as $$
  with due_jobs as (
    select j.work_record_id
    from public.education_reminder_jobs as j
    join public.work_record w on w.id = j.work_record_id
    where w.work_intime is not null and w.work_outtime is null
    and ((
      j.status = 'pending'
      and j.due_at <= now()
      and j.next_attempt_at <= now()
    ) or (
      j.status = 'processing'
      and j.locked_until <= now()
    ))
    order by j.due_at, j.work_record_id
    limit least(greatest(coalesce(p_batch_size, 50), 1), 100)
    for update of j skip locked
  )
  update public.education_reminder_jobs as j
  set status = 'processing',
      attempts = j.attempts + 1,
      locked_until = now() + interval '15 minutes',
      finished_at = null,
      updated_at = now()
  from due_jobs
  where j.work_record_id = due_jobs.work_record_id
  returning j.work_record_id, j.employee_id, j.work_date, j.due_at, j.attempts;
$$;

revoke all on function public.claim_due_education_reminder_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_due_education_reminder_jobs(integer) to service_role;

