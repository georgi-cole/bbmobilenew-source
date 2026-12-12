import type {
  WeatherConditionConfig,
  WeatherConditionId,
  WeatherConfigDocument,
  WeatherPhenomenon,
} from './weatherRuntime'

export interface WeatherDayState {
  day: number
  condition: WeatherConditionId
  temperatureC: number
  deltaC: number
  streak: number
  phenomenon?: WeatherPhenomenon
  generatedWithRevision: string
  bulletinId?: string
}

const WET_FOR_RAINBOW = new Set<WeatherConditionId>([
  'drizzle',
  'light_showers',
  'sun_showers',
  'rainy',
  'heavy_rain',
  'stormy',
])
const SUN_CAN_BREAK_THROUGH = new Set<WeatherConditionId>([
  'sunny',
  'mostly_sunny',
  'partly_cloudy',
  'light_showers',
  'sun_showers',
  'clearing',
])

/**
 * Safe offline fallback only. The canonical tuning and copy live in
 * public/config/weather-config.json and public/config/weather-bank.json.
 */
export const FALLBACK_WEATHER_CONFIG: WeatherConfigDocument = {
  schemaVersion: 2,
  revision: 'bundled-safe-fallback',
  enabled: true,
  temperature: {
    unit: 'auto',
    baseC: 18,
    minC: -8,
    maxC: 36,
    initialJitterC: 7,
    dailyDeltaMinC: -4,
    dailyDeltaMaxC: 4,
  },
  phenomena: { rainbowChanceAfterWet: 0.3 },
  conditions: {
    sunny: {
      family: 'clear',
      initialWeight: 18,
      tempBiasC: 2,
      transitions: { sunny: 34, mostly_sunny: 28, partly_cloudy: 24, cloudy: 8, clearing: 6 },
    },
    mostly_sunny: {
      family: 'clear',
      initialWeight: 15,
      tempBiasC: 1,
      transitions: {
        sunny: 20,
        mostly_sunny: 30,
        partly_cloudy: 28,
        cloudy: 10,
        sun_showers: 6,
        clearing: 6,
      },
    },
    partly_cloudy: {
      family: 'cloud',
      initialWeight: 18,
      transitions: {
        sunny: 10,
        mostly_sunny: 16,
        partly_cloudy: 30,
        cloudy: 22,
        light_showers: 10,
        sun_showers: 6,
        clearing: 6,
      },
    },
    cloudy: {
      family: 'cloud',
      initialWeight: 16,
      transitions: {
        partly_cloudy: 15,
        cloudy: 34,
        overcast: 18,
        drizzle: 8,
        light_showers: 10,
        rainy: 8,
        clearing: 7,
      },
    },
    overcast: {
      family: 'cloud',
      initialWeight: 7,
      tempBiasC: -1,
      transitions: { cloudy: 22, overcast: 30, drizzle: 14, rainy: 16, misty: 8, clearing: 10 },
    },
    misty: {
      family: 'mist',
      initialWeight: 6,
      tempBiasC: -1,
      transitions: { misty: 32, cloudy: 20, overcast: 14, foggy: 12, drizzle: 8, clearing: 14 },
    },
    foggy: {
      family: 'mist',
      initialWeight: 3,
      tempBiasC: -2,
      transitions: { foggy: 30, misty: 30, overcast: 16, cloudy: 10, clearing: 14 },
    },
    drizzle: {
      family: 'wet',
      initialWeight: 4,
      tempBiasC: -1,
      transitions: {
        drizzle: 26,
        overcast: 20,
        cloudy: 14,
        light_showers: 14,
        rainy: 14,
        clearing: 12,
      },
    },
    light_showers: {
      family: 'wet',
      initialWeight: 4,
      tempBiasC: -1,
      transitions: {
        light_showers: 24,
        partly_cloudy: 15,
        cloudy: 12,
        sun_showers: 15,
        rainy: 12,
        clearing: 22,
      },
    },
    sun_showers: {
      family: 'wet',
      initialWeight: 2,
      tempBiasC: 1,
      transitions: {
        sun_showers: 20,
        partly_cloudy: 22,
        mostly_sunny: 15,
        light_showers: 16,
        clearing: 22,
        sunny: 5,
      },
    },
    rainy: {
      family: 'wet',
      initialWeight: 6,
      tempBiasC: -2,
      transitions: {
        rainy: 32,
        overcast: 16,
        drizzle: 10,
        light_showers: 14,
        heavy_rain: 8,
        stormy: 5,
        clearing: 15,
      },
    },
    heavy_rain: {
      family: 'wet',
      initialWeight: 2,
      tempBiasC: -3,
      transitions: {
        heavy_rain: 24,
        rainy: 34,
        stormy: 14,
        overcast: 10,
        light_showers: 8,
        clearing: 10,
      },
    },
    stormy: {
      family: 'storm',
      initialWeight: 1,
      tempBiasC: -3,
      minTempC: 7,
      transitions: {
        stormy: 18,
        heavy_rain: 28,
        rainy: 22,
        overcast: 10,
        light_showers: 8,
        clearing: 14,
      },
    },
    snow_showers: {
      family: 'snow',
      initialWeight: 1,
      tempBiasC: -8,
      maxTempC: 5,
      transitions: { snow_showers: 30, snowy: 28, overcast: 14, cloudy: 8, clearing: 20 },
    },
    snowy: {
      family: 'snow',
      initialWeight: 1,
      tempBiasC: -10,
      maxTempC: 3,
      transitions: { snowy: 30, snow_showers: 30, overcast: 14, misty: 8, clearing: 18 },
    },
    clearing: {
      family: 'transition',
      initialWeight: 4,
      tempBiasC: 1,
      transitions: {
        clearing: 20,
        sunny: 20,
        mostly_sunny: 20,
        partly_cloudy: 20,
        cloudy: 8,
        sun_showers: 7,
        light_showers: 5,
      },
    },
  },
}

function hashText(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function seededWeatherUnit(seedText: string): number {
  let seed = hashText(seedText) || 0x6d2b79f5
  seed += 0x6d2b79f5
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function weightedCondition(
  weights: Partial<Record<WeatherConditionId, number>>,
  config: WeatherConfigDocument,
  seedText: string
): WeatherConditionId {
  const entries = Object.entries(weights)
    .filter(([id, weight]) => config.conditions[id as WeatherConditionId] && (weight ?? 0) > 0)
    .map(([id, weight]) => [id as WeatherConditionId, weight as number] as const)
  const fallbackEntries = Object.entries(config.conditions)
    .filter((entry): entry is [WeatherConditionId, WeatherConditionConfig] => Boolean(entry[1]))
    .map(([id, condition]) => [id, Math.max(0, condition.initialWeight)] as const)
  const pool = entries.length ? entries : fallbackEntries
  const total = pool.reduce((sum, [, weight]) => sum + weight, 0)
  if (pool.length === 0 || total <= 0) return 'partly_cloudy'
  let target = seededWeatherUnit(seedText) * total
  for (const [id, weight] of pool) {
    target -= weight
    if (target <= 0) return id
  }
  return pool[pool.length - 1][0]
}

function initialCondition(config: WeatherConfigDocument, gameId: string): WeatherConditionId {
  const weights: Partial<Record<WeatherConditionId, number>> = {}
  for (const [id, condition] of Object.entries(config.conditions)) {
    if (condition && condition.initialWeight > 0)
      weights[id as WeatherConditionId] = condition.initialWeight
  }
  return weightedCondition(weights, config, `${gameId}:weather:day:1:condition`)
}

function temperatureBounds(
  condition: WeatherConditionConfig | undefined,
  config: WeatherConfigDocument
): { min: number; max: number } {
  return {
    min: Math.max(config.temperature.minC, condition?.minTempC ?? config.temperature.minC),
    max: Math.min(config.temperature.maxC, condition?.maxTempC ?? config.temperature.maxC),
  }
}

export function generateWeatherDay(
  gameId: string,
  day: number,
  previous: WeatherDayState | null,
  config: WeatherConfigDocument
): WeatherDayState {
  const previousConfig = previous ? config.conditions[previous.condition] : undefined
  const condition = previous
    ? weightedCondition(
        previousConfig?.transitions ?? {},
        config,
        `${gameId}:weather:day:${day}:condition:${previous.condition}`
      )
    : initialCondition(config, gameId)
  const conditionConfig = config.conditions[condition]
  const bounds = temperatureBounds(conditionConfig, config)

  let temperatureC: number
  if (!previous) {
    const jitter =
      (seededWeatherUnit(`${gameId}:weather:day:${day}:temperature`) * 2 - 1) *
      config.temperature.initialJitterC
    temperatureC = config.temperature.baseC + jitter + (conditionConfig?.tempBiasC ?? 0)
  } else {
    const spread = config.temperature.dailyDeltaMaxC - config.temperature.dailyDeltaMinC
    const rawDelta =
      config.temperature.dailyDeltaMinC +
      seededWeatherUnit(`${gameId}:weather:day:${day}:temperature:${condition}`) * spread
    const previousBias = previousConfig?.tempBiasC ?? 0
    const nextBias = conditionConfig?.tempBiasC ?? 0
    temperatureC = previous.temperatureC + rawDelta + (nextBias - previousBias) * 0.35
  }
  temperatureC = Math.round(clamp(temperatureC, bounds.min, bounds.max))
  const deltaC = previous ? temperatureC - previous.temperatureC : 0
  const streak = previous?.condition === condition ? previous.streak + 1 : 1

  let phenomenon: WeatherPhenomenon | undefined
  const previousWasWet = previous ? WET_FOR_RAINBOW.has(previous.condition) : false
  const currentHasSunAndMoisture = condition === 'sun_showers'
  if ((previousWasWet && SUN_CAN_BREAK_THROUGH.has(condition)) || currentHasSunAndMoisture) {
    const baseChance = config.phenomena.rainbowChanceAfterWet
    const chance = currentHasSunAndMoisture ? Math.min(0.65, baseChance * 1.25) : baseChance
    if (seededWeatherUnit(`${gameId}:weather:day:${day}:rainbow`) < chance) phenomenon = 'rainbow'
  }

  return {
    day,
    condition,
    temperatureC,
    deltaC,
    streak,
    ...(phenomenon ? { phenomenon } : {}),
    generatedWithRevision: config.revision,
  }
}
