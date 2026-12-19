-- Reviewed rollout SQL; convert to a recorded Supabase migration before deployment.
-- Keep VITE_AD_REVENUE_ANALYTICS_ENABLED disabled until this check is deployed.
-- Add only events already recognized by the application, plus paid ad revenue.
-- Existing row-level security, column grants, and event data are unchanged.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter table public.player_events
  drop constraint if exists player_events_name_check,
  add constraint player_events_name_check check (name = any (array[
    'session_started'::text,
    'install_attribution'::text,
    'game_mode_selected'::text,
    'session_active'::text,
    'screen_view'::text,
    'screen_time'::text,
    'game_phase_view'::text,
    'experiment_exposure'::text,
    'final3_appeal_shown'::text,
    'final3_appeal_selected'::text,
    'final3_spectator_started'::text,
    'final3_spectator_completed'::text,
    'profile_created'::text,
    'profile_selected'::text,
    'character_selected'::text,
    'season_started'::text,
    'season_day_reached'::text,
    'player_eliminated'::text,
    'self_eviction'::text,
    'season_completed'::text,
    'season_abandoned'::text,
    'tribunal_action'::text,
    'minigame_started'::text,
    'minigame_completed'::text,
    'minigame_exited'::text,
    'social_module_opened'::text,
    'social_module_time'::text,
    'social_module_closed'::text,
    'social_action'::text,
    'game_action'::text,
    'store_shelf_selected'::text,
    'store_product_selected'::text,
    'store_purchase_started'::text,
    'store_purchase_completed'::text,
    'store_purchase_failed'::text,
    'eyeolean_purchase_completed'::text,
    'ad_revenue_paid'::text
  ]));

commit;
