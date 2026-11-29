create table if not exists public.balance_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state jsonb not null check (
    jsonb_typeof(state) = 'object' and
    jsonb_typeof(state -> 'records') = 'array' and
    jsonb_typeof(state -> 'settings') = 'object'
  ),
  revision uuid not null
);

alter table public.balance_accounts enable row level security;
revoke all on public.balance_accounts from anon;
grant select, insert, update on public.balance_accounts to authenticated;
grant select on public.balance_accounts to service_role;
drop policy if exists "Own account only" on public.balance_accounts;
create policy "Own account only" on public.balance_accounts
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create or replace function public.balance_reminder_accounts(after_user uuid default null)
returns table (user_id uuid, email text, state jsonb)
language sql stable security definer set search_path = ''
as $$
  select b.user_id, u.email, b.state
  from public.balance_accounts as b
  join auth.users as u on u.id = b.user_id
  where (after_user is null or b.user_id > after_user)
    and b.state #> '{settings,emailAlerts}' = 'true'::jsonb
    and u.email_confirmed_at is not null
  order by b.user_id
  limit 100
$$;

revoke all on function public.balance_reminder_accounts(uuid) from public, anon, authenticated;
grant execute on function public.balance_reminder_accounts(uuid) to service_role;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'balance_accounts'
  ) then
    alter publication supabase_realtime add table public.balance_accounts;
  end if;
end
$$;
