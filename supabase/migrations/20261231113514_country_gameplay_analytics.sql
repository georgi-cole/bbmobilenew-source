-- Store country only for new events whose player opted into country measurement.
-- Existing clients keep writing without the new columns and are not geolocated.
alter table public.player_events
  add column country_measurement_opt_in boolean not null default false,
  add column country_code text check (country_code ~ '^[A-Z]{2}$' and country_code not in ('XX', 'ZZ', 'EU', 'AA')),
  add column manual_test boolean not null default false;

comment on column public.player_events.country_code is
  'Approximate request-origin country, when opted in and available at receipt. Never GPS, IP, city, nationality or a historical guess.';
comment on column public.player_events.country_measurement_opt_in is
  'Explicit country-measurement choice for this event; old clients default to false.';
comment on column public.player_events.manual_test is
  'Installation voluntarily marked as test traffic, including on an official store build.';

create schema if not exists analytics_private;
revoke all on schema analytics_private from public, anon, authenticated;

-- Operator-managed overrides are for explicitly identified test installations only.
-- Do not infer identity or exclude all Bulgarian players from production classification.
create table analytics_private.test_installations (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  marked_at timestamptz not null default now()
);
alter table analytics_private.test_installations enable row level security;
revoke all on analytics_private.test_installations from public, anon, authenticated;

create function analytics_private.enrich_player_event() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  request_country text;
begin
  -- The only stored geography is the gateway country, never a client-supplied country.
  new.country_code := null;
  if new.country_measurement_opt_in then
    request_country := upper(btrim(coalesce(
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-ipcountry', ''
    )));
    if request_country ~ '^[A-Z]{2}$' and request_country not in ('XX', 'ZZ', 'EU', 'AA') then
      new.country_code := request_country;
    end if;
  end if;

  -- Tests win over contradictory store metadata; web/unknown clients cannot be
  -- counted as confirmed store production just by sending a production environment.
  if new.manual_test or new.is_test_install is true or new.traffic_class = 'test'
    or new.distribution_channel in ('testflight', 'qa', 'development')
    or new.build_channel in ('qa', 'development')
    or new.properties ->> 'app_environment' in ('qa', 'development') then
    new.traffic_class := 'test';
    new.is_test_install := true;
  elsif new.traffic_class = 'production' and new.is_test_install is false
    and new.distribution_channel in ('app_store', 'google_play')
    and new.build_channel = 'store' and new.properties ->> 'app_environment' = 'production' then
    new.traffic_class := 'production';
  else
    new.traffic_class := 'unclassified';
    new.is_test_install := null;
  end if;
  return new;
end;
$$;
revoke all on function analytics_private.enrich_player_event() from public, anon, authenticated;
create trigger enrich_player_event before insert on public.player_events
for each row execute function analytics_private.enrich_player_event();

-- Admin-only reporting surface, including unclassifiable legacy events.
create view analytics_private.player_events_classified with (security_invoker = true) as
select e.*,
  case
    when t.owner_id is not null or e.manual_test or e.is_test_install is true or e.traffic_class = 'test'
      or e.distribution_channel in ('testflight', 'qa', 'development')
      or e.build_channel in ('qa', 'development')
      or e.properties ->> 'app_environment' in ('qa', 'development') then 'test'
    when e.traffic_class = 'production' and e.is_test_install is false
      and e.distribution_channel in ('app_store', 'google_play')
      and e.build_channel = 'store' and e.properties ->> 'app_environment' = 'production' then 'production'
    else 'unclassified'
  end as effective_traffic_class
from public.player_events e
left join analytics_private.test_installations t on t.owner_id = e.owner_id;
revoke all on analytics_private.player_events_classified from public, anon, authenticated;

create index player_events_country_traffic_time_idx
  on public.player_events (country_code, traffic_class, received_at desc)
  where country_code is not null;

comment on column public.player_events.properties is
  'Allowlisted pseudonymous event details. No raw click IDs, IP addresses, GPS or conversation text are stored in event properties.';
