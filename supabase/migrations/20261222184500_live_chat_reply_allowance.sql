create index live_chat_owner_recent_requests on big_eye_live.seasons
  (owner, ((state->'requests'->(-1)->>'createdAt')::bigint));

create table big_eye_live.reply_ad_claims (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  season_id text not null references big_eye_live.seasons(season_id) on delete cascade,
  game_day integer not null check (game_day between 1 and 3650),
  ad_unit text not null check (ad_unit ~ '^[0-9]{10}$'),
  issued_at timestamptz not null default pg_catalog.clock_timestamp(),
  confirmed_at timestamptz,
  transaction_id text unique,
  check ((confirmed_at is null) = (transaction_id is null))
);
create index live_chat_reply_ad_owner on big_eye_live.reply_ad_claims (owner, confirmed_at);
create index live_chat_reply_ad_season on big_eye_live.reply_ad_claims (owner, season_id, game_day);
alter table big_eye_live.reply_ad_claims enable row level security;
revoke all on big_eye_live.reply_ad_claims from public, anon, authenticated;
grant select, insert, update, delete on big_eye_live.reply_ad_claims to service_role;

-- Reuse the same accounting revision and shared lock as the receipt store.
create function public.live_chat_read_allowance(
  p_owner uuid, p_season text, p_game_day integer, p_utc_day integer
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  snapshot jsonb;
  day_start bigint := p_utc_day::bigint * 86400000;
  utc_start timestamptz := pg_catalog.to_timestamp(p_utc_day::bigint * 86400);
  used integer;
  ad_rewards integer;
  ads_used integer;
begin
  snapshot := public.live_chat_read(p_owner, p_season);
  if snapshot is null then return null; end if;

  select count(*) into used
    from big_eye_live.seasons s
    cross join lateral pg_catalog.jsonb_array_elements(s.state->'requests') as turn
    where s.owner = p_owner
      and (s.state->'requests'->(-1)->>'createdAt')::bigint >= day_start
      and (turn->>'createdAt')::bigint >= day_start
      and (turn->>'createdAt')::bigint < day_start + 86400000
      and turn->>'kind' <> 'initiative'
      and (turn->'outcome'->>'status' = 'ok' or (
        turn->'outcome' is null and s.pending_until > extract(epoch from pg_catalog.clock_timestamp()) * 1000
      ));

  select count(*) into ad_rewards from big_eye_live.reply_ad_claims
    where owner = p_owner and season_id = p_season and game_day = p_game_day
      and confirmed_at is not null;
  select count(*) into ads_used from big_eye_live.reply_ad_claims
    where owner = p_owner and confirmed_at >= utc_start
      and confirmed_at < utc_start + interval '1 day';

  return snapshot || pg_catalog.jsonb_build_object('allowance', pg_catalog.jsonb_build_object(
    'utcDay', p_utc_day, 'used', used, 'adRewards', ad_rewards, 'adsRemaining', greatest(0, 5 - ads_used)
  ));
end;
$$;

create function public.live_chat_begin_reply_ad(
  p_owner uuid, p_season text, p_game_day integer, p_ad_unit text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  reward_id uuid;
  moment timestamptz := pg_catalog.clock_timestamp();
  utc_start timestamptz := pg_catalog.date_trunc('day', moment, 'UTC');
begin
  perform 1 from big_eye_live.accounting where singleton for update;
  if not exists (select 1 from big_eye_live.seasons where owner = p_owner and season_id = p_season)
    or (select count(*) from big_eye_live.reply_ad_claims where owner = p_owner and confirmed_at >= utc_start) >= 5
    or exists (
      select 1 from big_eye_live.reply_ad_claims
      where owner = p_owner and issued_at > moment - interval '20 seconds' and confirmed_at is null
    ) then return null; end if;

  delete from big_eye_live.reply_ad_claims
    where owner = p_owner and confirmed_at is null and issued_at < moment - interval '1 day';
  insert into big_eye_live.reply_ad_claims(owner, season_id, game_day, ad_unit)
    values (p_owner, p_season, p_game_day, p_ad_unit) returning id into reward_id;
  return reward_id;
end;
$$;

-- Called only after checking Google's signature. Each view is creditable once.
create function public.live_chat_confirm_reply_ad(p_claim uuid, p_transaction text, p_ad_unit text)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  claim big_eye_live.reply_ad_claims%rowtype;
  moment timestamptz := pg_catalog.clock_timestamp();
  utc_start timestamptz := pg_catalog.date_trunc('day', moment, 'UTC');
begin
  perform 1 from big_eye_live.accounting where singleton for update;
  select * into claim from big_eye_live.reply_ad_claims where id = p_claim;
  if not found or claim.confirmed_at is not null or claim.ad_unit <> p_ad_unit
    or claim.issued_at < moment - interval '15 minutes'
    or exists (select 1 from big_eye_live.reply_ad_claims where transaction_id = p_transaction)
    or (select count(*) from big_eye_live.reply_ad_claims where owner = claim.owner and confirmed_at >= utc_start) >= 5
    then return; end if;
  update big_eye_live.reply_ad_claims set confirmed_at = moment, transaction_id = p_transaction
    where id = p_claim;
  update big_eye_live.accounting set revision = revision + 1 where singleton;
end;
$$;

-- The owner supplies a conservative estimate below the confirmed promotional
-- balance. It expires with the grant and cannot renew itself or buy credits.
create function public.set_live_chat_promo_grant(p_provider text, p_limit_micro_eur bigint, p_expires_at timestamptz)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  moment timestamptz := pg_catalog.clock_timestamp();
begin
  if p_provider is null or p_provider not in ('openai', 'gemini')
    or p_limit_micro_eur is null or p_limit_micro_eur <= 0 or p_limit_micro_eur > 1000000000
    or p_expires_at is null or p_expires_at <= moment or p_expires_at > moment + interval '45 days'
    then raise exception 'Enter a positive amount and the verified grant expiry'; end if;
  perform 1 from big_eye_live.accounting where singleton for update;
  if exists (
    select 1 from big_eye_live.seasons where pending_until > extract(epoch from moment) * 1000
  ) then raise exception 'Retry when current Live Chat requests have settled'; end if;
  update big_eye_live.accounting set revision = revision + 1,
    state = state || pg_catalog.jsonb_build_object(
      case p_provider when 'openai' then 'promoGrant' else 'geminiPromoGrant' end, pg_catalog.jsonb_build_object(
      'startedAt', pg_catalog.floor(extract(epoch from moment) * 1000),
      'expiresAt', pg_catalog.floor(extract(epoch from p_expires_at) * 1000),
      'limit', p_limit_micro_eur, 'committed', 0
    )) where singleton;
end;
$$;

revoke all on function public.live_chat_read_allowance(uuid, text, integer, integer),
  public.live_chat_begin_reply_ad(uuid, text, integer, text),
  public.live_chat_confirm_reply_ad(uuid, text, text),
  public.set_live_chat_promo_grant(text, bigint, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.live_chat_read_allowance(uuid, text, integer, integer),
  public.live_chat_begin_reply_ad(uuid, text, integer, text),
  public.live_chat_confirm_reply_ad(uuid, text, text) to service_role;
