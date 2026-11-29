begin;

create table if not exists public.balance_households (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  partner_id uuid unique references auth.users(id) on delete set null,
  invited_email text,
  invite_until timestamptz,
  state jsonb not null,
  revision uuid not null default gen_random_uuid(),
  check (owner_id <> partner_id),
  check (
    jsonb_typeof(state) = 'object' and
    coalesce(jsonb_typeof(state -> 'items') = 'array', false) and
    coalesce(jsonb_typeof(state -> 'budgets') = 'object', false) and
    state - 'items' - 'budgets' = '{}'::jsonb and
    octet_length(state::text) <= 524288
  )
);

alter table public.balance_households enable row level security;
revoke all on public.balance_households from public, anon, authenticated;

create or replace function public.balance_household_snapshot()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'list', (
      select jsonb_build_object(
        'id', h.id, 'state', h.state, 'revision', h.revision,
        'is_owner', h.owner_id = auth.uid(),
        'has_partner', h.partner_id is not null,
        'invited_email', case when h.owner_id = auth.uid() and h.invite_until > now() then h.invited_email end
      )
      from public.balance_households h
      where auth.uid() in (h.owner_id, h.partner_id)
    ),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'from', owner.email) order by h.invite_until)
      from public.balance_households h
      join auth.users owner on owner.id = h.owner_id
      join auth.users guest on guest.id = auth.uid()
      where guest.email_confirmed_at is not null and lower(guest.email) = h.invited_email
        and h.invite_until > now() and h.partner_id is null
        and not exists (select 1 from public.balance_households current_list where auth.uid() in (current_list.owner_id, current_list.partner_id))
    ), '[]'::jsonb)
  )
$$;

create or replace function public.balance_household_command(
  action text, target text default null, payload jsonb default null, expected uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_email text;
  updated integer;
begin
  if actor is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  select lower(email) into actor_email from auth.users where id = actor and email_confirmed_at is not null;
  if actor_email is null then raise exception 'Confirmed email required' using errcode = '42501'; end if;

  if action in ('invite', 'save') then
    if payload is null or jsonb_typeof(payload) <> 'object'
      or coalesce(jsonb_typeof(payload -> 'items') <> 'array', true)
      or coalesce(jsonb_typeof(payload -> 'budgets') <> 'object', true)
      or payload - 'items' - 'budgets' <> '{}'::jsonb
      or octet_length(payload::text) > 524288 then
      raise exception 'Invalid household state';
    end if;
    if jsonb_array_length(payload -> 'items') > 2000 or exists (
      select 1 from jsonb_array_elements(payload -> 'items') as item
      where case when jsonb_typeof(item) <> 'object' then true else
        item - 'id' - 'name' - 'section' - 'status' - 'price' - 'priority' <> '{}'::jsonb or
        coalesce(length(item ->> 'id') not between 1 and 100, true) or
        coalesce(length(item ->> 'name') not between 1 and 100, true) or
        coalesce(length(item ->> 'section') not between 1 and 60, true) or
        jsonb_typeof(item -> 'id') <> 'string' or jsonb_typeof(item -> 'name') <> 'string' or
        jsonb_typeof(item -> 'section') <> 'string' or
        coalesce(item ->> 'status' not in ('owned', 'pending'), true) or
        coalesce(item ->> 'priority' not in ('soon', 'normal', 'later'), false) or
        case jsonb_typeof(item -> 'price')
          when 'number' then (item ->> 'price')::numeric not between 0 and 99999999999 or
            trunc((item ->> 'price')::numeric) <> (item ->> 'price')::numeric
          when 'null' then false
          else true
        end
      end
    ) or exists (
      select 1 from jsonb_each(payload -> 'budgets') as budget
      where length(budget.key) not between 1 and 60 or
        case when jsonb_typeof(budget.value) = 'number' then
          budget.value::numeric not between 0 and 99999999999 or trunc(budget.value::numeric) <> budget.value::numeric
        else true end
    ) or exists (
      select 1 from jsonb_array_elements(payload -> 'items') as item
      group by item ->> 'id' having count(*) > 1
    ) then raise exception 'Invalid articles or budgets';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));

  case action
    when 'invite' then
      target := lower(trim(target));
      if target is null or target = actor_email or length(target) > 254 or target !~ '^[^ @]+@[^ @]+\.[^ @]+$' then
        raise exception 'Invalid invitation email';
      end if;
      if exists (select 1 from public.balance_households where partner_id = actor) then
        raise exception 'Already a member';
      end if;
      if exists (select 1 from public.balance_households where owner_id = actor) then
        update public.balance_households set invited_email = target, invite_until = now() + interval '7 days'
        where owner_id = actor and partner_id is null;
        if not found then raise exception 'Already sharing'; end if;
      else
        insert into public.balance_households (owner_id, invited_email, invite_until, state)
        values (actor, target, now() + interval '7 days', payload);
      end if;
    when 'accept' then
      if exists (select 1 from public.balance_households where actor in (owner_id, partner_id)) then
        raise exception 'Already a member';
      end if;
      update public.balance_households set partner_id = actor, invited_email = null, invite_until = null
      where id = target::uuid and invited_email = actor_email and invite_until > now() and partner_id is null;
      if not found then raise exception 'Invitation unavailable' using errcode = '42501'; end if;
    when 'save' then
      update public.balance_households set state = payload, revision = gen_random_uuid()
      where id = target::uuid and revision = expected and actor in (owner_id, partner_id);
      get diagnostics updated = row_count;
      if updated = 0 then raise exception 'Version changed or access revoked' using errcode = '40001'; end if;
    when 'revoke' then
      update public.balance_households set partner_id = null, invited_email = null, invite_until = null
      where id = target::uuid and owner_id = actor;
      if not found then raise exception 'Owner required' using errcode = '42501'; end if;
    when 'leave' then
      update public.balance_households set partner_id = null where id = target::uuid and partner_id = actor;
      if not found then raise exception 'Partner required' using errcode = '42501'; end if;
    else
      raise exception 'Invalid action';
  end case;
  return public.balance_household_snapshot();
end
$$;

revoke all on function public.balance_household_snapshot() from public, anon, authenticated;
revoke all on function public.balance_household_command(text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.balance_household_snapshot() to authenticated;
grant execute on function public.balance_household_command(text, text, jsonb, uuid) to authenticated;

commit;
