import {
  FALLBACK_WEATHER_CONFIG as FALLBACK_CONFIG,
  generateWeatherDay as generateDay,
  seededWeatherUnit as seededUnit,
  type WeatherDayState,
} from './weatherGeneration'
export type { WeatherDayState } from './weatherGeneration'
import type { Player } from '../types'
import {
  getWeatherRuntime,
  type WeatherBankDocument,
  type WeatherConditionId,
  type WeatherPhenomenon,
  type WeatherTemperatureUnit,
} from './weatherRuntime'

export type WeatherPresentationAtmosphere = WeatherConditionId | 'sunset' | 'starry' | 'rainbow'

interface WeatherHistoryDocument {
  schemaVersion: 2
  gameId: string
  days: Record<string, WeatherDayState>
}

const HISTORY_PREFIX = 'bbmobilenew_weather_history_v2:'

const FALLBACK_START_TITLES: Record<WeatherConditionId, string> = {
  sunny: 'Day {day} opens under clear skies. ☀️',
  mostly_sunny: 'Day {day} starts bright, with a few clouds passing through. 🌤️',
  partly_cloudy: 'Day {day} opens with sun and cloud sharing the sky. ⛅',
  cloudy: 'Day {day} eases in beneath soft clouds. ☁️',
  overcast: 'Day {day} begins under a solid grey sky. ☁️',
  misty: 'Day {day} opens behind a thin veil of mist. 🌫️',
  foggy: 'Day {day} wakes inside a bank of fog. 🌫️',
  drizzle: 'A fine drizzle greets Day {day}. 🌧️',
  light_showers: 'Day {day} begins with passing showers. 🌦️',
  sun_showers: 'Sunshine and showers arrive together on Day {day}. 🌦️',
  rainy: 'Day {day} wakes to steady rain at the windows. 🌧️',
  heavy_rain: 'Day {day} opens beneath a curtain of heavy rain. 🌧️',
  stormy: 'Day {day} begins beneath a distant rumble. ⚡',
  snow_showers: 'Day {day} starts with snow showers drifting past the windows. 🌨️',
  snowy: 'Day {day} arrives with quiet snow settling outside. ❄️',
  clearing: 'Day {day} begins as the cloud starts to break. 🌤️',
}

const FALLBACK_END_TITLES: Record<string, string> = {
  sunset: 'Day {day} settles into golden hour. Everything else can wait until morning. 🌇',
  starry: 'Day {day} winds down beneath a clear, quiet sky. ✨',
  partly_cloudy: 'Day {day} fades beneath broken cloud and the last light of evening. ⛅',
  cloudy: 'Day {day} closes beneath a calm layer of cloud. ☁️',
  overcast: 'Day {day} ends under a quiet, overcast sky. ☁️',
  rainy: 'Day {day} ends with rain on the glass and the hub tucked inside. 🌧️',
  misty: 'Day {day} fades into a soft silver mist. 🌫️',
  foggy: 'Fog closes around the hub as Day {day} ends. 🌫️',
  snowy: 'Day {day} closes with snow settling softly outside. ❄️',
  stormy: 'Day {day} ends with thunder rolling somewhere beyond the walls. ⚡',
  rainbow: 'The shower moves on and a last rainbow catches the evening light. 🌈',
}

const CONDITION_LABELS: Record<WeatherConditionId, string> = {
  sunny: 'Clear',
  mostly_sunny: 'Mostly sunny',
  partly_cloudy: 'Partly cloudy',
  cloudy: 'Cloudy',
  overcast: 'Overcast',
  misty: 'Misty',
  foggy: 'Foggy',
  drizzle: 'Drizzle',
  light_showers: 'Light showers',
  sun_showers: 'Sun showers',
  rainy: 'Rain',
  heavy_rain: 'Heavy rain',
  stormy: 'Thunderstorms',
  snow_showers: 'Snow showers',
  snowy: 'Snow',
  clearing: 'Clearing',
}

function readHistory(gameId: string): WeatherHistoryDocument {
  if (typeof window === 'undefined') return { schemaVersion: 2, gameId, days: {} }
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(`${HISTORY_PREFIX}${gameId}`) ?? 'null'
    ) as WeatherHistoryDocument | null
    if (parsed?.schemaVersion === 2 && parsed.gameId === gameId && parsed.days) return parsed
  } catch {
    // Corrupt or unavailable storage simply regenerates deterministic weather.
  }
  return { schemaVersion: 2, gameId, days: {} }
}

function writeHistory(history: WeatherHistoryDocument): void {
  if (typeof window === 'undefined') return
  try {
    const entries = Object.entries(history.days)
      .sort(([left], [right]) => Number(left) - Number(right))
      .slice(-60)
    window.localStorage.setItem(
      `${HISTORY_PREFIX}${history.gameId}`,
      JSON.stringify({ ...history, days: Object.fromEntries(entries) })
    )
  } catch {
    // Weather persistence is best-effort; deterministic generation remains safe.
  }
}

/**
 * Resolve a day once and retain it by gameId. Remote config changes therefore
 * influence future unresolved days without rewriting weather the player has seen.
 */
export function resolveWeatherDay(gameId: string | undefined, day: number): WeatherDayState {
  const resolvedGameId = gameId ?? 'preview-game'
  const safeDay = Math.max(1, Math.round(day || 1))
  const history = readHistory(resolvedGameId)
  const existing = history.days[String(safeDay)]
  if (existing) return existing

  const runtime = getWeatherRuntime()
  const config =
    runtime?.config?.enabled === false ? FALLBACK_CONFIG : (runtime?.config ?? FALLBACK_CONFIG)
  let previous: WeatherDayState | null = null
  for (let cursor = 1; cursor <= safeDay; cursor += 1) {
    const key = String(cursor)
    const stored = history.days[key]
    if (stored) {
      previous = stored
      continue
    }
    const generated = generateDay(resolvedGameId, cursor, previous, config)
    history.days[key] = generated
    previous = generated
  }
  writeHistory(history)
  return history.days[String(safeDay)]
}

export function getDayStartAtmosphere(day: WeatherDayState): WeatherPresentationAtmosphere {
  return day.phenomenon === 'rainbow' ? 'rainbow' : day.condition
}

export function getDayEndAtmosphere(
  gameId: string | undefined,
  day: WeatherDayState
): WeatherPresentationAtmosphere {
  if (day.phenomenon === 'rainbow') return 'rainbow'
  switch (day.condition) {
    case 'stormy':
      return 'stormy'
    case 'snowy':
    case 'snow_showers':
      return 'snowy'
    case 'misty':
      return 'misty'
    case 'foggy':
      return 'foggy'
    case 'drizzle':
    case 'light_showers':
    case 'rainy':
    case 'heavy_rain':
      return 'rainy'
    case 'overcast':
      return 'overcast'
    case 'cloudy':
      return 'cloudy'
    case 'partly_cloudy':
    case 'sun_showers':
      return 'partly_cloudy'
    case 'sunny':
    case 'mostly_sunny':
    case 'clearing':
      return seededUnit(`${gameId ?? 'preview-game'}:weather:day:${day.day}:day-end`) < 0.34
        ? 'starry'
        : 'sunset'
    default:
      return 'sunset'
  }
}

function cleanCardTemplate(template: string, day: number): string {
  return (
    template
      .replaceAll('{day}', String(day))
      // Temperature belongs to the later daily bulletin, not the opening card.
      .replace(/\s*\n?\s*\{temp\}/g, '')
      .trim()
  )
}

export function getWeatherTransitionTitle(input: {
  atmosphere: WeatherPresentationAtmosphere
  phase: 'week_start' | 'week_end'
  day: number
  seedKey: string
}): string {
  if (input.atmosphere === 'rainbow' && input.phase === 'week_start') {
    return 'The rain breaks and a rainbow appears over the hub. 🌈'
  }

  const bank = getWeatherRuntime()?.bank
  const templates =
    input.phase === 'week_start'
      ? bank?.dayStartTitles[input.atmosphere as WeatherConditionId]
      : bank?.dayEndTitles[input.atmosphere]
  if (templates?.length) {
    const index = Math.floor(
      seededUnit(`${input.seedKey}:${bank?.revision}:title`) * templates.length
    )
    return cleanCardTemplate(templates[index], input.day)
  }

  const fallback =
    input.phase === 'week_start'
      ? FALLBACK_START_TITLES[input.atmosphere as WeatherConditionId]
      : FALLBACK_END_TITLES[input.atmosphere]
  return cleanCardTemplate(
    fallback ?? `Day {day} ${input.phase === 'week_start' ? 'begins' : 'comes to a close'}.`,
    input.day
  )
}

function prefersFahrenheit(): boolean {
  if (typeof navigator === 'undefined') return false
  try {
    const locale = new Intl.Locale(navigator.language)
    const region = locale.region?.toUpperCase()
    return region != null && ['US', 'BS', 'BZ', 'KY', 'FM', 'MH', 'PW', 'LR'].includes(region)
  } catch {
    return /^en-US\b/i.test(navigator.language)
  }
}

function resolvedUnit(unit: WeatherTemperatureUnit): 'c' | 'f' {
  if (unit === 'c' || unit === 'f') return unit
  return prefersFahrenheit() ? 'f' : 'c'
}

export function formatWeatherTemperature(tempC: number): string {
  const unit = resolvedUnit(getWeatherRuntime()?.config.temperature.unit ?? 'auto')
  if (unit === 'f') return `${Math.round((tempC * 9) / 5 + 32)}°F`
  return `${Math.round(tempC)}°C`
}

export function formatWeatherDelta(deltaC: number): string {
  const unit = resolvedUnit(getWeatherRuntime()?.config.temperature.unit ?? 'auto')
  const absolute = Math.abs(deltaC)
  if (unit === 'f') return `${Math.max(1, Math.round((absolute * 9) / 5))}°F`
  return `${Math.max(1, Math.round(absolute))}°C`
}

function livingAiPlayers(players: Player[]): Player[] {
  return players.filter(
    (player) => !player.isUser && player.status !== 'evicted' && player.status !== 'jury'
  )
}

function displayNames(
  players: Player[],
  gameId: string,
  day: number
): { player: string; players: string } {
  const pool = livingAiPlayers(players)
  if (pool.length === 0) return { player: 'someone', players: 'a couple of players' }
  const firstIndex = Math.floor(seededUnit(`${gameId}:weather:day:${day}:person:1`) * pool.length)
  const first = pool[firstIndex]
  const remaining = pool.filter((player) => player.id !== first.id)
  const second = remaining.length
    ? remaining[Math.floor(seededUnit(`${gameId}:weather:day:${day}:person:2`) * remaining.length)]
    : null
  return {
    player: first.name,
    players: second ? `${first.name} and ${second.name}` : first.name,
  }
}

function eligibleBulletins(bank: WeatherBankDocument, day: WeatherDayState) {
  const phenomenonSpecific = day.phenomenon
    ? bank.bulletins.filter((template) => template.phenomenon === day.phenomenon)
    : []
  const source = phenomenonSpecific.length
    ? phenomenonSpecific
    : bank.bulletins.filter((template) => !template.phenomenon)
  return source.filter((template) => {
    if (template.conditions?.length && !template.conditions.includes(day.condition)) return false
    if (template.minTempC != null && day.temperatureC < template.minTempC) return false
    if (template.maxTempC != null && day.temperatureC > template.maxTempC) return false
    if (template.minStreak != null && day.streak < template.minStreak) return false
    if (day.day === 1 && (template.minDeltaC != null || template.maxDeltaC != null)) return false
    if (template.minDeltaC != null && day.deltaC < template.minDeltaC) return false
    if (template.maxDeltaC != null && day.deltaC > template.maxDeltaC) return false
    return true
  })
}

function chooseBulletinId(
  gameId: string,
  day: WeatherDayState,
  bank: WeatherBankDocument,
  recentIds: Set<string>
): string | null {
  const eligible = eligibleBulletins(bank, day)
  if (eligible.length === 0) return null
  const fresh = eligible.filter((template) => !recentIds.has(template.id))
  const pool = fresh.length ? fresh : eligible
  const total = pool.reduce((sum, template) => sum + (template.weight ?? 1), 0)
  let target = seededUnit(`${gameId}:weather:day:${day.day}:bulletin:${bank.revision}`) * total
  for (const template of pool) {
    target -= template.weight ?? 1
    if (target <= 0) return template.id
  }
  return pool[pool.length - 1]?.id ?? null
}

/** Build and remember one mid/late-day bulletin; never repeats a recent template if avoidable. */
export function buildWeatherBulletin(input: {
  gameId: string | undefined
  day: WeatherDayState
  players: Player[]
  forcePhenomenon?: WeatherPhenomenon
}): string {
  const gameId = input.gameId ?? 'preview-game'
  const effectiveDay: WeatherDayState = input.forcePhenomenon
    ? { ...input.day, phenomenon: input.forcePhenomenon }
    : input.day
  const bank = getWeatherRuntime()?.bank
  const names = displayNames(input.players, gameId, effectiveDay.day)

  if (!bank) {
    return `${formatWeatherTemperature(effectiveDay.temperatureC)} outside. ${
      CONDITION_LABELS[effectiveDay.condition]
    } conditions are holding around the hub.`
  }

  const history = readHistory(gameId)
  const current = history.days[String(effectiveDay.day)] ?? effectiveDay
  const recentIds = new Set(
    [effectiveDay.day - 1, effectiveDay.day - 2, effectiveDay.day - 3]
      .map((day) => history.days[String(day)]?.bulletinId)
      .filter((id): id is string => Boolean(id))
  )
  const bulletinId = current.bulletinId ?? chooseBulletinId(gameId, effectiveDay, bank, recentIds)
  const template = bank.bulletins.find((entry) => entry.id === bulletinId)
  if (!template) {
    return `${formatWeatherTemperature(effectiveDay.temperatureC)} outside. ${
      CONDITION_LABELS[effectiveDay.condition]
    } conditions are holding around the hub.`
  }

  if (!current.bulletinId) {
    history.days[String(effectiveDay.day)] = { ...current, bulletinId: template.id }
    writeHistory(history)
  }

  return template.text
    .replaceAll('{temp}', formatWeatherTemperature(effectiveDay.temperatureC))
    .replaceAll('{delta}', formatWeatherDelta(effectiveDay.deltaC))
    .replaceAll('{streak}', String(effectiveDay.streak))
    .replaceAll('{player}', names.player)
    .replaceAll('{players}', names.players)
    .replaceAll('{condition}', CONDITION_LABELS[effectiveDay.condition])
}

export function clearWeatherHistoryForGame(gameId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(`${HISTORY_PREFIX}${gameId}`)
  } catch {
    // Best-effort debug/test helper.
  }
}
