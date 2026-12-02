create function public.register_worker_apns_subscription(p_employee_id uuid, p_endpoint text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_endpoint is null or p_endpoint !~ '^apns:(development|production):([a-f0-9]{2}){16,255}$' then
    raise exception 'Invalid APNs endpoint' using errcode = '22023';
  end if;

  -- Serialize this short replacement against other subscription writes.
  lock table public.push_subscriptions in share row exclusive mode;

  delete from public.push_subscriptions
  where employee_id = p_employee_id or endpoint = p_endpoint;

  insert into public.push_subscriptions (employee_id, endpoint, p256dh, auth)
  values (p_employee_id, p_endpoint, '', '');
end;
$$;

revoke all on function public.register_worker_apns_subscription(uuid, text) from public, anon, authenticated;
grant execute on function public.register_worker_apns_subscription(uuid, text) to service_role;
