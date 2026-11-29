begin;

create table if not exists public.balance_device_link_quota (
  user_id uuid primary key references auth.users(id) on delete cascade,
  issued_at timestamptz not null
);

alter table public.balance_device_link_quota enable row level security;
revoke all on table public.balance_device_link_quota from public, anon, authenticated;

create or replace function public.balance_device_link_slot(actor uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with claimed as (
    insert into public.balance_device_link_quota (user_id, issued_at)
    values (actor, now())
    on conflict (user_id) do update set issued_at = excluded.issued_at
    where public.balance_device_link_quota.issued_at < now() - interval '15 seconds'
    returning user_id
  )
  select exists (select 1 from claimed)
$$;

revoke all on function public.balance_device_link_slot(uuid) from public, anon, authenticated;
grant execute on function public.balance_device_link_slot(uuid) to service_role;

commit;
