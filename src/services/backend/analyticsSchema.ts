import type { ProductEvent } from '../liveOps/productTelemetry'
import { AD_REVENUE_EVENT, sanitizeAdRevenueProperties } from '../ads/adRevenueTelemetry'
import { isPurchaseFailureReason } from '../../vip/purchaseFailureReason'

const EVENT_FIELDS: Record<string, readonly string[]> = {
  session_started: [
    'platform',
    'app_version',
    'app_build',
    'device_type',
    'device_family',
    'device_model',
    'operating_system',
    'browser',
  ],
  install_attribution: [
    'install_source',
    'install_medium',
    'install_campaign',
    'install_campaign_id',
    'referrer_present',
    'gclid_present',
    'gbraid_present',
  ],
  game_mode_selected: ['game_mode', 'game_mode_label'],
  session_active: ['active_seconds'],
  screen_view: ['screen_id', 'screen_group'],
  screen_time: ['screen_id', 'screen_group', 'duration_seconds'],
  game_phase_view: ['phase', 'week'],
  experiment_exposure: ['experiment', 'variant'],
  final3_appeal_shown: ['game_mode', 'game_mode_label'],
  final3_appeal_selected: ['game_mode', 'game_mode_label', 'appeal'],
  final3_spectator_started: ['minigame_id', 'variant', 'presentation', 'placement'],
  final3_spectator_completed: ['winner_known'],
  profile_created: [],
  profile_selected: [],
  character_selected: ['character_id', 'character_label'],
  season_started: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'season_index',
    'game_id',
  ],
  season_day_reached: ['game_mode', 'game_mode_label', 'day', 'phase'],
  player_eliminated: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'placement',
    'player_status',
    'elimination_type',
    'season_index',
    'game_id',
  ],
  self_eviction: ['game_mode', 'game_mode_label', 'week', 'day', 'phase', 'placement'],
  season_completed: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'season_index',
    'game_id',
    'placement',
    'total_players',
    'days_alive',
    'made_jury',
    'was_evicted',
  ],
  season_abandoned: ['game_mode', 'game_mode_label', 'week', 'day', 'season_index', 'game_id'],
  tribunal_action: [
    'action_id',
    'game_mode',
    'game_mode_label',
    'season_index',
    'game_id',
    'week',
    'day',
    'phase',
  ],
  minigame_started: [
    'game_key',
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'source',
    'minigame_id',
  ],
  minigame_completed: [
    'game_key',
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'source',
    'minigame_id',
    'partial',
    'won',
    'score',
    'duration_seconds',
    'placement',
    'participant_count',
    'last_place',
  ],
  minigame_exited: [
    'game_key',
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'source',
    'minigame_id',
    'partial',
    'duration_seconds',
    'exit_reason',
    'won',
    'score',
    'placement',
    'participant_count',
    'last_place',
  ],
  social_module_opened: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'module_session_id',
  ],
  social_module_time: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'module_session_id',
    'duration_seconds',
  ],
  social_module_closed: [
    'game_mode',
    'game_mode_label',
    'week',
    'day',
    'phase',
    'module_session_id',
    'close_reason',
  ],
  social_action: ['action_id', 'game_mode', 'game_mode_label', 'phase', 'week', 'day'],
  game_action: ['action_id', 'game_mode', 'game_mode_label', 'phase', 'week', 'day'],
  store_shelf_selected: ['shelf_id'],
  store_product_selected: ['product_key'],
  store_purchase_started: ['product_key'],
  store_purchase_completed: ['product_key'],
  store_purchase_failed: ['product_key', 'failure_reason'],
  eyeolean_purchase_completed: ['item_key', 'game_mode', 'game_mode_label', 'week', 'day'],
}

export function sanitizeAnalyticsEvent(event: ProductEvent): ProductEvent | null {
  if (event.name === AD_REVENUE_EVENT) {
    const properties = sanitizeAdRevenueProperties(event.properties)
    return properties ? { ...event, properties } : null
  }
  const allowed = EVENT_FIELDS[event.name]
  if (!allowed) return null
  const properties: ProductEvent['properties'] = {}
  for (const key of allowed) {
    const value = event.properties[key]
    if (key === 'failure_reason') {
      if (isPurchaseFailureReason(value)) properties[key] = value
      continue
    }
    if (typeof value === 'number' && Number.isFinite(value)) properties[key] = value
    else if (typeof value === 'boolean') properties[key] = value
    else if (typeof value === 'string' && /^[a-zA-Z0-9 _./#-]{1,80}$/.test(value))
      properties[key] = value
  }
  return { ...event, properties }
}
