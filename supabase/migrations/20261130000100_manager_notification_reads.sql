create table public.manager_notification_reads (
  manager_id uuid not null references auth.users(id) on delete cascade,
  detail_path text not null check (detail_path ~ '^/manager/(leave|inspection/special-remarks)/[a-zA-Z0-9_-]+$'),
  read_at timestamptz not null default now(),
  primary key (manager_id, detail_path)
);
alter table public.manager_notification_reads enable row level security;
revoke all on public.manager_notification_reads from public, anon, authenticated;
grant select, insert on public.manager_notification_reads to service_role;
