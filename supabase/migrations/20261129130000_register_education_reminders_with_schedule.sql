-- now() is transaction-stable, so the due time matches the value written by registration.
create function public.register_daily_education_reminders_with_schedule(p_work_date date, p_employee_ids uuid[])
returns table(registered_count integer, due_at timestamptz, schedules text[], cron_timezone text)
language sql security definer set search_path = ''
as $$
  select r.registered_count, now() + make_interval(mins => r.delay_minutes),
    array(select distinct j.schedule::text from cron.job j
          where j.active and j.database = current_database()
            and (j.command like '%education_reminders_function_url%'
              or j.command like '%/functions/v1/education-reminders%'
              or j.command like '%/api/cron/education-reminders%')),
    coalesce(nullif(current_setting('cron.timezone', true), ''), 'UTC')
  from public.register_daily_education_reminders(p_work_date, p_employee_ids) r;
$$;
revoke all on function public.register_daily_education_reminders_with_schedule(date, uuid[]) from public, anon, authenticated;
grant execute on function public.register_daily_education_reminders_with_schedule(date, uuid[]) to service_role;
