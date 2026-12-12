import { describe, expect, it } from 'vitest'
import {
  FALLBACK_WEATHER_CONFIG,
  generateWeatherDay,
  type WeatherDayState,
} from '../../src/weather/weatherGeneration'

// These fixed outputs were captured from the pre-extraction weatherEngine.ts
// at 10930d1, rather than calculated by another copy of the new implementation.
describe('shared weather generation preserves the browser rules', () => {
  it('retains the established fallback sequence without browser runtime or storage', () => {
    expect(typeof window).toBe('undefined')
    const days: WeatherDayState[] = []
    let previous: WeatherDayState | null = null
    for (let day = 1; day <= 8; day += 1) {
      previous = generateWeatherDay(
        'weather-golden-fallback',
        day,
        previous,
        FALLBACK_WEATHER_CONFIG
      )
      days.push(previous)
    }

    expect(
      days.map(({ day, condition, temperatureC, deltaC, streak }) => [
        day,
        condition,
        temperatureC,
        deltaC,
        streak,
      ])
    ).toEqual([
      [1, 'overcast', 14, 0, 1],
      [2, 'cloudy', 14, 0, 1],
      [3, 'overcast', 12, -2, 1],
      [4, 'rainy', 11, -1, 1],
      [5, 'overcast', 11, 0, 1],
      [6, 'rainy', 10, -1, 1],
      [7, 'drizzle', 10, 0, 1],
      [8, 'cloudy', 14, 4, 1],
    ])
    expect(days.every((day) => day.generatedWithRevision === 'bundled-safe-fallback')).toBe(true)
    expect(days.every((day) => day.phenomenon === undefined)).toBe(true)
  })

  it('keeps the existing temperature bound for snow', () => {
    const config = structuredClone(FALLBACK_WEATHER_CONFIG)
    config.revision = 'bounded-snow'
    config.temperature.baseC = 35
    config.temperature.initialJitterC = 0
    config.conditions = {
      snowy: { family: 'snow', initialWeight: 1, maxTempC: 3, transitions: { snowy: 1 } },
    }

    expect(generateWeatherDay('weather-golden-snow', 1, null, config)).toEqual({
      day: 1,
      condition: 'snowy',
      temperatureC: 3,
      deltaC: 0,
      streak: 1,
      generatedWithRevision: 'bounded-snow',
    })
  })

  it('retains the wet-to-clearing rainbow and temperature continuity', () => {
    const config = structuredClone(FALLBACK_WEATHER_CONFIG)
    config.revision = 'wet-clearing'
    config.phenomena.rainbowChanceAfterWet = 1
    config.conditions = {
      rainy: {
        family: 'wet',
        initialWeight: 1,
        tempBiasC: -2,
        transitions: { clearing: 1 },
      },
      clearing: {
        family: 'transition',
        initialWeight: 0,
        tempBiasC: 1,
        transitions: { clearing: 1 },
      },
    }
    const first = generateWeatherDay('weather-golden-rainbow', 1, null, config)
    expect(first).toEqual({
      day: 1,
      condition: 'rainy',
      temperatureC: 11,
      deltaC: 0,
      streak: 1,
      generatedWithRevision: 'wet-clearing',
    })
    expect(generateWeatherDay('weather-golden-rainbow', 2, first, config)).toEqual({
      day: 2,
      condition: 'clearing',
      temperatureC: 14,
      deltaC: 3,
      streak: 1,
      phenomenon: 'rainbow',
      generatedWithRevision: 'wet-clearing',
    })
  })
})
