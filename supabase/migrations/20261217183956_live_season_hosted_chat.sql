create schema big_eye_live;
revoke all on schema big_eye_live from public, anon, authenticated;
grant usage on schema big_eye_live to service_role;

create table big_eye_live.accounting (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  state jsonb not null check (jsonb_typeof(state) = 'object')
);

insert into big_eye_live.accounting (state)
values ('{"committed":0,"frozen":false,"cooldown":0,"recentRequests":[]}');

create table big_eye_live.seasons (
  season_id text primary key,
  owner uuid not null,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  pending_until bigint not null default 0 check (pending_until >= 0)
);

create index live_chat_owner_pending on big_eye_live.seasons (owner, pending_until);
create table big_eye_live.testers (
  account_id uuid primary key references auth.users (id) on delete cascade
);
alter table big_eye_live.accounting enable row level security;
alter table big_eye_live.seasons enable row level security;
alter table big_eye_live.testers enable row level security;
revoke all on all tables in schema big_eye_live from public, anon, authenticated;
grant select, update on big_eye_live.accounting to service_role;
grant select, insert, update on big_eye_live.seasons to service_role;
grant select on big_eye_live.testers to service_role;

create function public.live_chat_tester_allowed(p_owner uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from big_eye_live.testers where account_id = p_owner);
$$;

-- A shared lock keeps global spending and the requested season on one revision.
create function public.live_chat_read(p_owner uuid, p_season text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  ledger big_eye_live.accounting%rowtype;
  season big_eye_live.seasons%rowtype;
begin
  select * into strict ledger from big_eye_live.accounting where singleton for share;
  select * into season from big_eye_live.seasons where season_id = p_season;
  if season.owner is not null and season.owner <> p_owner then
    return null;
  end if;
  return jsonb_build_object(
    'revision', ledger.revision,
    'global', ledger.state,
    'season', season.state,
    'ownerPending', exists (
      select 1 from big_eye_live.seasons
      where owner = p_owner and pending_until > extract(epoch from clock_timestamp()) * 1000
    ),
    'seasonLimit', season.owner is null and (
      select count(*) from big_eye_live.seasons where owner = p_owner
    ) >= 512
  );
end;
$$;

-- Only the worker that commits a reservation can start the provider request.
-- The same revision check serializes settlements from independent workers.
create function public.live_chat_commit(
  p_owner uuid,
  p_season text,
  p_revision bigint,
  p_global jsonb,
  p_state jsonb,
  p_pending_until bigint
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  observed_revision bigint;
  existing_owner uuid;
begin
  select revision into strict observed_revision
    from big_eye_live.accounting where singleton for update;
  if observed_revision <> p_revision then
    return false;
  end if;
  select owner into existing_owner from big_eye_live.seasons where season_id = p_season;
  if existing_owner is not null and existing_owner <> p_owner then
    return false;
  end if;
  if existing_owner is null and (
    select count(*) from big_eye_live.seasons where owner = p_owner
  ) >= 512 then
    return false;
  end if;
  insert into big_eye_live.seasons (season_id, owner, state, pending_until)
  values (p_season, p_owner, p_state, p_pending_until)
  on conflict (season_id) do update
  set state = excluded.state, pending_until = excluded.pending_until;
  update big_eye_live.accounting set revision = revision + 1, state = p_global where singleton;
  return true;
end;
$$;

revoke all on function public.live_chat_read(uuid, text) from public, anon, authenticated;
revoke all on function public.live_chat_tester_allowed(uuid) from public, anon, authenticated;
revoke all on function public.live_chat_commit(uuid, text, bigint, jsonb, jsonb, bigint)
  from public, anon, authenticated;
grant execute on function public.live_chat_read(uuid, text) to service_role;
grant execute on function public.live_chat_tester_allowed(uuid) to service_role;
grant execute on function public.live_chat_commit(uuid, text, bigint, jsonb, jsonb, bigint)
  to service_role;
