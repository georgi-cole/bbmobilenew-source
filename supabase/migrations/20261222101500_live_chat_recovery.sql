-- Update the retry rules without changing account strikes or saved seasons.
create or replace function public.live_chat_moderate(
  p_player uuid,
  p_request text default null,
  p_message text default null,
  p_violation boolean default false,
  p_check_repeat boolean default false
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  current_strikes integer;
  current_restore_count integer;
  prior_message text;
  prior_decision integer;
  moment timestamptz;
  decision integer := 0;
begin
  if p_request is null then
    select strikes into current_strikes from public.live_chat_safety_accounts
      where player_id = p_player;
    return case when current_strikes = 3 then 3 else 0 end;
  end if;
  if p_request !~ '^[0-9a-f]{64}$' or p_message is null or p_message !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Live Chat attempt';
  end if;

  insert into public.live_chat_safety_accounts (player_id) values (p_player)
    on conflict (player_id) do nothing;
  select strikes, restore_count into current_strikes, current_restore_count
    from public.live_chat_safety_accounts where player_id = p_player for update;
  if current_strikes = 3 then
    return 3;
  end if;

  moment := pg_catalog.clock_timestamp();
  select message_hash, a.decision into prior_message, prior_decision
    from public.live_chat_safety_attempts a
    where player_id = p_player and request_hash = p_request;
  if found then
    return case
      when prior_message <> p_message then 4
      when prior_decision >= 3 then 4 -- A restored account can send a new turn.
      else prior_decision
    end;
  end if;

  -- The gateway checks repetition against delivered turns. The legacy
  -- p_check_repeat argument is retained for workers during deployment.
  if p_violation then
    decision := current_strikes + 1;
    update public.live_chat_safety_accounts set strikes = decision where player_id = p_player;
  end if;

  delete from public.live_chat_safety_attempts
    where player_id = p_player and created_at < moment - interval '1 day';
  insert into public.live_chat_safety_attempts
    (player_id, request_hash, message_hash, decision, created_at, restore_count)
    values (p_player, p_request, p_message, decision, moment, current_restore_count);
  return decision;
end;
$$;

-- Owner-operated spending limit. The current UTC day starts with all its
-- existing spend and holds, including requests from before this migration.
create function public.set_live_chat_daily_budget(p_limit_micro_eur integer)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  ledger jsonb;
  utc_day bigint;
  day_start bigint;
  day_spend bigint;
begin
  if p_limit_micro_eur is not null and p_limit_micro_eur < 20000 then
    raise exception 'Live Chat daily limit must cover at least one reservation';
  end if;

  select state into strict ledger from big_eye_live.accounting where singleton for update;
  if p_limit_micro_eur is null then
    ledger := ledger - 'dailyLimit';
  else
    utc_day := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) / 86400);
    day_start := utc_day * 86400000;
    select coalesce(sum(
      case when hold->>'status' = 'settled' then (hold->>'actualCostMicroEur')::bigint
      else (hold->'request'->>'maxCostMicroEur')::bigint end
    ), 0) into day_spend
    from big_eye_live.seasons s
    cross join lateral pg_catalog.jsonb_array_elements(s.state->'requests') as turn
    cross join lateral pg_catalog.jsonb_array_elements(s.state->'budget'->'reservations') as hold
    where (turn->>'createdAt')::bigint >= day_start
      and (turn->>'createdAt')::bigint < day_start + 86400000
      and turn->>'id' = hold->'request'->>'requestId';

    ledger := ledger || pg_catalog.jsonb_build_object(
      'dailyLimit', p_limit_micro_eur,
      'dailyBudget', pg_catalog.jsonb_build_object('day', utc_day, 'committed', day_spend)
    );
  end if;
  update big_eye_live.accounting set revision = revision + 1, state = ledger where singleton;
end;
$$;

revoke all on function public.set_live_chat_daily_budget(integer)
  from public, anon, authenticated, service_role;

-- Release the shared circuit breaker after an owner reviews its exact revision.
-- Individual season breaches and provider holds remain in the accounting ledger.
create function public.resume_live_chat_after_accounting_review(p_reviewed_revision bigint)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  update big_eye_live.accounting
    set revision = revision + 1,
        state = state || pg_catalog.jsonb_build_object(
          'frozen', false,
          'accountingReviewedAt', pg_catalog.clock_timestamp()
        )
    where singleton and revision = p_reviewed_revision and state->>'frozen' = 'true'
      and not exists (
        select 1 from big_eye_live.seasons
        where pending_until > extract(epoch from pg_catalog.clock_timestamp()) * 1000
      );
  return found;
end;
$$;

revoke all on function public.resume_live_chat_after_accounting_review(bigint)
  from public, anon, authenticated, service_role;
