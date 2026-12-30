export interface SocialPersonality {
  warmth: number
  loyalty: number
  assertiveness: number
  emotionalReactivity: number
  strategicCalculation: number
  gossipPropensity: number
  riskTolerance: number
  forgiveness: number
  socialEnergy: number
  deceptionComfort: number
  publicConflictComfort: number
  dramaSeeking: number
}

/**
 * JSON-compatible authored profiles. Missing/custom contestants receive a
 * deterministic profile from their stable ID, so no cast collapses to one
 * generic personality.
 */
export const SOCIAL_PERSONALITY_BANK: Record<string, Partial<SocialPersonality>> = {
  finn: {
    warmth: 0.36,
    loyalty: 0.62,
    assertiveness: 0.45,
    emotionalReactivity: 0.28,
    strategicCalculation: 0.88,
    gossipPropensity: 0.34,
    riskTolerance: 0.44,
    forgiveness: 0.52,
    socialEnergy: 0.42,
    deceptionComfort: 0.57,
    publicConflictComfort: 0.3,
    dramaSeeking: 0.14,
  },
  mimi: {
    warmth: 0.82,
    loyalty: 0.78,
    assertiveness: 0.34,
    emotionalReactivity: 0.62,
    strategicCalculation: 0.48,
    gossipPropensity: 0.38,
    riskTolerance: 0.32,
    forgiveness: 0.75,
    socialEnergy: 0.58,
    deceptionComfort: 0.24,
    publicConflictComfort: 0.2,
    dramaSeeking: 0.06,
  },
  rae: {
    warmth: 0.55,
    loyalty: 0.55,
    assertiveness: 0.86,
    emotionalReactivity: 0.72,
    strategicCalculation: 0.63,
    gossipPropensity: 0.58,
    riskTolerance: 0.74,
    forgiveness: 0.38,
    socialEnergy: 0.82,
    deceptionComfort: 0.52,
    publicConflictComfort: 0.8,
    dramaSeeking: 0.68,
  },
  nova: {
    warmth: 0.74,
    loyalty: 0.57,
    assertiveness: 0.62,
    emotionalReactivity: 0.52,
    strategicCalculation: 0.56,
    gossipPropensity: 0.66,
    riskTolerance: 0.64,
    forgiveness: 0.6,
    socialEnergy: 0.9,
    deceptionComfort: 0.5,
    publicConflictComfort: 0.54,
    dramaSeeking: 0.32,
  },
  leo: {
    warmth: 0.48,
    loyalty: 0.46,
    assertiveness: 0.82,
    emotionalReactivity: 0.45,
    strategicCalculation: 0.84,
    gossipPropensity: 0.54,
    riskTolerance: 0.78,
    forgiveness: 0.35,
    socialEnergy: 0.85,
    deceptionComfort: 0.74,
    publicConflictComfort: 0.67,
    dramaSeeking: 0.54,
  },
}

const HOUSEMATE_CHARACTER_TRAITS: Record<string, Partial<SocialPersonality>> = {
  kian: {
    warmth: 0.8,
    loyalty: 0.82,
    assertiveness: 0.57,
    emotionalReactivity: 0.52,
    strategicCalculation: 0.68,
    gossipPropensity: 0.34,
    riskTolerance: 0.4,
    forgiveness: 0.68,
    socialEnergy: 0.75,
    deceptionComfort: 0.25,
    publicConflictComfort: 0.32,
    dramaSeeking: 0.16,
  },
  lux: {
    warmth: 0.46,
    loyalty: 0.7,
    assertiveness: 0.64,
    emotionalReactivity: 0.5,
    strategicCalculation: 0.75,
    gossipPropensity: 0.18,
    riskTolerance: 0.58,
    forgiveness: 0.35,
    socialEnergy: 0.53,
    deceptionComfort: 0.55,
    publicConflictComfort: 0.31,
    dramaSeeking: 0.12,
  },
  zed: {
    warmth: 0.26,
    loyalty: 0.36,
    assertiveness: 0.65,
    emotionalReactivity: 0.23,
    strategicCalculation: 0.95,
    gossipPropensity: 0.25,
    riskTolerance: 0.66,
    forgiveness: 0.41,
    socialEnergy: 0.47,
    deceptionComfort: 0.64,
    publicConflictComfort: 0.47,
    dramaSeeking: 0.12,
  },
  kai: { warmth: 0.48, strategicCalculation: 0.83, gossipPropensity: 0.36 },
  ivy: { warmth: 0.65, strategicCalculation: 0.65, forgiveness: 0.64 },
  ash: { loyalty: 0.76, assertiveness: 0.29, socialEnergy: 0.35, publicConflictComfort: 0.14 },
  remy: { warmth: 0.68, loyalty: 0.44, socialEnergy: 0.83, deceptionComfort: 0.7 },
  blue: { loyalty: 0.68, strategicCalculation: 0.76, gossipPropensity: 0.29, socialEnergy: 0.39 },
  jax: { warmth: 0.7, assertiveness: 0.76, publicConflictComfort: 0.57, riskTolerance: 0.78 },
  echo: { warmth: 0.68, loyalty: 0.73, publicConflictComfort: 0.26, socialEnergy: 0.38 },
  vee: { warmth: 0.76, assertiveness: 0.44, strategicCalculation: 0.8, socialEnergy: 0.67 },
  sol: { warmth: 0.81, emotionalReactivity: 0.56, forgiveness: 0.74, socialEnergy: 0.83 },
  quinn: {
    warmth: 0.39,
    emotionalReactivity: 0.25,
    strategicCalculation: 0.88,
    deceptionComfort: 0.78,
  },
  aria: { warmth: 0.77, loyalty: 0.73, assertiveness: 0.43, publicConflictComfort: 0.28 },
  dex: { warmth: 0.4, assertiveness: 0.6, strategicCalculation: 0.79, dramaSeeking: 0.12 },
  rune: {
    warmth: 0.65,
    emotionalReactivity: 0.78,
    gossipPropensity: 0.23,
    publicConflictComfort: 0.3,
  },
  bea: { warmth: 0.86, loyalty: 0.78, emotionalReactivity: 0.59, forgiveness: 0.74 },
  nico: { warmth: 0.72, assertiveness: 0.58, gossipPropensity: 0.58, deceptionComfort: 0.72 },
  lia: { warmth: 0.69, loyalty: 0.79, emotionalReactivity: 0.32, strategicCalculation: 0.71 },
  ali: { warmth: 0.73, loyalty: 0.77, assertiveness: 0.38, publicConflictComfort: 0.28 },
  noa: { warmth: 0.84, loyalty: 0.75, gossipPropensity: 0.32, socialEnergy: 0.65 },
  pax: { warmth: 0.77, emotionalReactivity: 0.34, strategicCalculation: 0.72, forgiveness: 0.77 },
  rey: { warmth: 0.86, loyalty: 0.76, forgiveness: 0.72, socialEnergy: 0.75 },
  bella: { warmth: 0.8, loyalty: 0.81, assertiveness: 0.63, socialEnergy: 0.81 },
}

function hashUnit(seed: string, salt: number): number {
  let hash = 2166136261 ^ salt
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (Math.abs(hash) % 10_001) / 10_000
}

function generatedProfile(playerId: string): SocialPersonality {
  return {
    warmth: 0.25 + hashUnit(playerId, 1) * 0.65,
    loyalty: 0.2 + hashUnit(playerId, 2) * 0.75,
    assertiveness: 0.2 + hashUnit(playerId, 3) * 0.75,
    emotionalReactivity: 0.15 + hashUnit(playerId, 4) * 0.8,
    strategicCalculation: 0.2 + hashUnit(playerId, 5) * 0.75,
    gossipPropensity: 0.1 + hashUnit(playerId, 6) * 0.85,
    riskTolerance: 0.15 + hashUnit(playerId, 7) * 0.8,
    forgiveness: 0.15 + hashUnit(playerId, 8) * 0.8,
    // Custom contestants should vary, but never become effectively silent.
    socialEnergy: 0.4 + hashUnit(playerId, 9) * 0.5,
    deceptionComfort: 0.1 + hashUnit(playerId, 10) * 0.85,
    publicConflictComfort: 0.1 + hashUnit(playerId, 11) * 0.85,
    // Generated profiles can be spirited, but do not default to conflict-seeking.
    dramaSeeking: 0.08 + hashUnit(playerId, 12) * 0.32,
  }
}

export function getSocialPersonality(playerId: string, characterAware = false): SocialPersonality {
  const bank =
    characterAware && Object.hasOwn(HOUSEMATE_CHARACTER_TRAITS, playerId)
      ? HOUSEMATE_CHARACTER_TRAITS
      : SOCIAL_PERSONALITY_BANK
  const overrides = Object.hasOwn(bank, playerId) ? bank[playerId] : undefined
  return { ...generatedProfile(playerId), ...overrides }
}
