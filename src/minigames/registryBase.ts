import { getVerdictBoardRules } from '../components/HangmanChallengeComp/verdictRules'
// MODULE: src/minigames/registry.ts
// Unified minigame registry ported from bbmobile/js/minigames/registry.js
// Each entry includes metadata, scoring adapter, and module path for dynamic import.

import { mulberry32 } from '../store/rng'

// ─── Types ────────────────────────────────────────────────────────────────────

export type ScoringAdapterName =
  | 'raw'
  | 'rankPoints'
  | 'timeToPoints'
  | 'lowerBetter'
  | 'binary'
  | 'authoritative'

export type MetricKind = 'count' | 'time' | 'accuracy' | 'endurance' | 'hybrid' | 'points'

export type GameCategory = 'arcade' | 'endurance' | 'logic' | 'trivia'

export interface GameRegistryEntry {
  key: string
  title: string
  description: string
  /** Bullet-point instructions shown in the Rules modal before the game. */
  instructions: string[]
  /** Whether results for this game should be communicated as scores or placements/ranks. */
  resultMode?: 'score' | 'placement'
  metricKind: MetricKind
  metricLabel: string
  /** Milliseconds before the game auto-ends (0 = unlimited / game controls its own end). */
  timeLimitMs: number
  /**
   * When true the game itself determines the authoritative winner
   * and the scoring adapter defers to game-reported winner.
   */
  authoritative: boolean
  scoringAdapter: ScoringAdapterName
  scoringParams?: Record<string, number>
  /**
   * 'react' for games implemented as React components; 'legacy' (default) for games
   * loaded via LegacyMinigameWrapper from a JS bundle.
   */
  implementation?: 'react' | 'legacy'
  /**
   * When implementation === 'react', identifies which React component to render.
   * MinigameHost uses this key to select the correct component.
   */
  reactComponentKey?: string
  /** The game shows its own roster or standings during play. */
  providesLiveRoster?: boolean
  /** Path relative to src/minigames/legacy/, used for dynamic import. Only required when implementation !== 'react'. */
  modulePath?: string
  /** True for all games ported from bbmobile. */
  legacy: boolean
  /**
   * Relative weight for random selection (higher = picked more often).
   * All non-retired games default to 1; increase for popular games.
   */
  weight: number
  category: GameCategory
  /** True if this entry should not be selected for new challenges. */
  retired: boolean
  /** Retired games with this flag remain available in Surveyeval's rotation. */
  survivalModeEligible?: boolean
  /** Optional safe participant-count bounds for random scheduling. */
  minPlayers?: number
  maxPlayers?: number
  /** Key of the game that supersedes this one (for retired games). */
  replacedBy?: string
  /** VIP/Premium Challenges version launched in place of this canonical game. */
  premiumReplacementKey?: string
  /** Premium Challenges/VIP upgrade included in the marketplace's premium minigame catalog. */
  premiumExperience?: 'presentation' | 'variant'
  /** Direct-access registry entry reserved for VIP/Premium Challenges owners. */
  vipOnly?: boolean
}

export function supportsPlayerCount(game: GameRegistryEntry, playerCount: number): boolean {
  return (
    playerCount >= (game.minPlayers ?? 1) &&
    playerCount <= (game.maxPlayers ?? Number.POSITIVE_INFINITY)
  )
}

export function isPlacementRankingGame(game: Pick<GameRegistryEntry, 'resultMode'>): boolean {
  return game.resultMode === 'placement'
}

// ─── Registry ─────────────────────────────────────────────────────────────────

const REGISTRY: Record<string, GameRegistryEntry> = {
  countHouse: {
    key: 'countHouse',
    title: 'Count House',
    description: 'Count objects appearing on screen quickly and accurately',
    instructions: [
      'Objects appear briefly on screen',
      'Count how many you see',
      'Enter your count using the number pad',
      'Submit before time expires',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Accuracy %',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'count-house.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  triviaPulse: {
    key: 'triviaPulse',
    title: 'Trivia Pulse',
    description: 'Time-pressured strategy trivia questions',
    instructions: [
      'Questions appear about game history and gameplay',
      'Select from multiple choice answers',
      'Faster correct answers score more points',
      'Answer as many as possible before time runs out',
    ],
    metricKind: 'hybrid',
    metricLabel: 'Score',
    timeLimitMs: 45_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'trivia-pulse.js',
    legacy: true,
    weight: 2,
    category: 'trivia',
    retired: true,
  },

  quickTap: {
    key: 'quickTap',
    title: 'Quick Tap Race',
    description: 'Tap quickly, grab useful boosts, and finish with the strongest score.',
    instructions: [
      'Wait for the start signal, then tap the play area as quickly as you can.',
      'Grab on-screen boosters when they appear to build your score faster.',
      'Avoid any setbacks and keep tapping until the round ends.',
      'The highest score wins.',
    ],
    metricKind: 'count',
    metricLabel: 'Taps',
    timeLimitMs: 30_000,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react' as const,
    reactComponentKey: 'QuickTapRace',
    premiumExperience: 'variant',
    legacy: false,
    weight: 2,
    category: 'arcade',
    retired: false,
  },

  quickTapSeasons: {
    key: 'quickTapSeasons',
    // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
    title: 'Quick Tap Race 2: Seasons',
    description:
      // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
      'Race through a shifting year where every season changes the rhythm and value of your taps.',
    instructions: [
      // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
      'Wait for the start signal, then tap the play area as quickly as you can.',
      // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
      'Adapt when the season changes because each one affects your score differently.',
      // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
      'Open mystery boxes to transform the race conditions.',
      // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
      'Keep tapping until the 40-second race ends. The highest score wins.',
    ],
    metricKind: 'points',
    metricLabel: 'Points', // i18n-ignore: Minigame registry metadata is localized centrally once the shared rules modal supports translation keys.
    timeLimitMs: 40_000,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react' as const,
    reactComponentKey: 'QuickTapSeasons',
    premiumExperience: 'variant',
    legacy: false,
    weight: 1,
    category: 'arcade',
    retired: false,
  },

  memoryMatch: {
    key: 'memoryMatch',
    title: 'Memory Colors',
    description: 'Watch the colour sequence, then rebuild it in the same order.',
    instructions: [
      'Watch the colour swatches as they appear.',
      'Select the swatches in the exact same order.',
      'The sequence becomes more challenging as you progress.',
      'Reach the furthest stage to win; close results are decided by accuracy and speed.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Rounds',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'MemoryColors',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  timingBar: {
    key: 'timingBar',
    title: 'Timing Bar',
    description: 'Stop the bar at the centre and lock in your best shot',
    instructions: [
      'A bar bounces back and forth across the screen',
      'Stop the bar as close to the centre as possible',
      'You can stop the bar multiple times to test your timing',
      'Only one stop can be locked in as your final answer per round',
      'Each extra soft stop costs -6% accuracy',
      'Lock in before the timer runs out or you score 0%',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Accuracy %',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'TimingBar',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  wordAnagram: {
    key: 'wordAnagram',
    title: 'Word Anagram',
    description: 'Unscramble game words',
    instructions: [
      'Scrambled letters appear on screen',
      'Drag or tap letters to rearrange them',
      'Form the correct game word',
      'Submit your answer',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Words',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'word-anagram.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  targetPractice: {
    key: 'targetPractice',
    title: 'Bullseye Blitz',
    description: 'Pop targets, dodge the bombs!',
    instructions: [
      'Bullseye Blitz is now a knockout bracket — survive each round to stay alive',
      'Targets appear on the arena — tap them before they shrink away',
      '🎯 Standard targets are worth +10 pts',
      '⭐ Bonus targets are worth +25 pts but disappear faster',
      '💣 Hazard targets penalise you −15 pts if tapped — avoid them!',
      'Each new round gets faster and more dangerous, and results are revealed before the next round begins',
    ],
    metricKind: 'points',
    metricLabel: 'Points',
    timeLimitMs: 20_000,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BullseyeBlitz',
    legacy: false,
    weight: 1,
    category: 'arcade',
    retired: true,
  },

  boxedOut: {
    key: 'boxedOut',
    title: 'BOXPOCALYPSE',
    description: 'Secretly pick one of three boxes. Avoid the crowd, collect points and survive.',
    instructions: [
      'Three boxes carry different visible rewards from 100 to 500 points, refreshed each round. Everyone secretly chooses one.',
      'The uniquely most popular box explodes: its occupants receive zero points and lose one life.',
      'If the highest selection count is tied, no box explodes and everyone earns their chosen reward.',
      'Start with three lives. Reach zero and you are eliminated.',
      'After ten rounds the highest-scoring survivor wins, or win early as the only survivor.',
      'If all remaining players are eliminated together, highest score among those last-round players wins.',
      'An exact first-place score tie is resolved by a closest-without-going-over numerical question.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Survival points',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BoxedOut',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 4,
    maxPlayers: 16,
  },

  estimationGame: {
    key: 'estimationGame',
    title: 'Estimation',
    description: 'Estimate the figures you see before the board disappears.',
    instructions: [
      'Study the figures and count what the prompt asks for.',
      'Enter your best estimate before time runs out.',
      'Later boards may be quicker or use mixed figures, so read the prompt carefully.',
      'The most accurate overall performance wins.',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Avg Accuracy %',
    timeLimitMs: 0,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react',
    reactComponentKey: 'EstimationGame',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  holdWall: {
    key: 'holdWall',
    title: 'Hold the Wall',
    description: 'Endurance competition — press and hold the wall, last player standing wins.',
    instructions: [
      'Press and HOLD the wall panel to stay in the competition.',
      'Releasing the wall means you drop out immediately.',
      'AI players will drop off at random times — outlast them all.',
      'Last player standing wins the prize.',
    ],
    resultMode: 'placement',
    metricKind: 'endurance',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'HoldTheWall',
    legacy: false,
    weight: 1,
    category: 'endurance',
    retired: false,
  },

  biographyBlitz: {
    key: 'biographyBlitz',
    title: 'Biography Blitz',
    description:
      "Trivia competition — answer questions about player biographies. Wrong answer and you're out!",
    instructions: [
      "Each round a question about a player's biography is revealed.",
      'Tap the correct answer before the timer runs out.',
      'Answer incorrectly and you are eliminated.',
      'Last player standing wins the prize.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BiographyBlitz',
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: true,
  },

  famousFigures: {
    key: 'famousFigures',
    title: 'Famous Figures',
    description: 'Identify famous historical figures from a series of clues.',
    instructions: [
      'A historical figure is hidden behind clues.',
      'Make your guess when you are ready, or reveal another clue for help.',
      'Earlier correct guesses earn the stronger result.',
      'Build the best total across the match to win.',
    ],
    metricKind: 'endurance',
    metricLabel: 'Time (s)',
    timeLimitMs: 120_000,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'FamousFigures',
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: false,
  },

  silentSaboteur: {
    key: 'silentSaboteur',
    title: 'Silent Saboteur',
    description:
      'Someone secretly plants a bomb. Read the clues, trust your instincts, and find them before the group gets picked off.',
    instructions: [
      'There is one hidden saboteur. They stay in the game until you catch them.',
      'Each round, the saboteur secretly chooses someone to receive the bomb.',
      'Check the clues and past votes, then name a suspect—or sit the vote out.',
      'If the top vote names the saboteur, they are out. If not, the person with the bomb is out.',
      'If the vote is tied, the person with the bomb breaks the tie if they voted. If they did not vote, they leave.',
      'When only two players remain, everyone eliminated becomes the jury and picks who they think the saboteur is.',
      'A correct jury pick creates one sole survivor. A wrong or tied pick lets the saboteur win.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'SilentSaboteur',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  percentagePanic: {
    key: 'percentagePanic',
    title: 'Percentage Panic',
    description:
      'Guess what people really admit: dating drama, food feuds, awkward habits, and wild opinions. Final two play Higher or Lower.',
    instructions: [
      'Everyone estimates the same published survey percentage, from 0 to 100. Each question names the surveyed group and shows the survey year.',
      'You have 20 seconds to lock your estimate; a timeout locks the current slider value.',
      'Your round score is minus the absolute difference from the published answer.',
      'Rounds 1–8 award cumulative points; nobody is eliminated.',
      'After round 9, the two highest cumulative scores reach the final. A tie is broken by faster total response time, then a seeded tie-break.',
      'The finalist with the higher cumulative score chooses who guesses first or second.',
      'The finalists alternate guesses and see only Higher or Lower until one guesses exactly.',
      'Each reveal adds another sourced result from the poll or a related survey.',
      'You get three hints for the game. Each costs five points and offers three nearby percentages, including the answer.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Cumulative points',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'PercentagePanic',
    providesLiveRoster: true,
    legacy: false,
    // Pooled with Majority Rules for the campaign's crowd-prediction challenge option.
    weight: 1,
    category: 'trivia',
    retired: false,
    minPlayers: 2,
    maxPlayers: 16,
  },

  majorityRules: {
    key: 'majorityRules',
    title: 'Majority Rules',
    description:
      'Pick the answer you think the crowd will choose. Fall into the minority and you are out.',
    instructions: [
      'Each round presents a social question with several answer options.',
      'Everyone locks in an answer at the same time.',
      'You get 3 hints for the whole game, and each hint can only be used once.',
      'Players in the minority are eliminated.',
      'If no distinct, small minority is found (including ties), nobody is eliminated and a new question begins.',
      'The last contestants face a final head-to-head to decide the winner.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'MajorityRules',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  tiltedLedge: {
    key: 'tiltedLedge',
    title: 'The Tilted Ledge',
    description: 'Keep balance on a tilting ledge with telegraphed jerks',
    instructions: [
      'Hold your balance on a narrow ledge',
      'The ledge tilts and jerks unexpectedly',
      'Tap left or right to compensate',
      'Last as long as possible',
    ],
    metricKind: 'endurance',
    metricLabel: 'Time (s)',
    timeLimitMs: 0,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react',
    reactComponentKey: 'TiltedLedge',
    legacy: false,
    weight: 1,
    category: 'endurance',
    retired: true,
  },

  pressurePlank: {
    key: 'pressurePlank',
    title: 'Pressure Plank',
    description: 'Keep your balance needle inside the safe zone as long as possible',
    instructions: [
      "A balance needle shows how far you've leaned left or right",
      'Tap LEFT or RIGHT to counteract drift and stay centred',
      'Periodic surges will push you off balance — react quickly!',
      'The safe zone gradually narrows to about 4% of the full gauge',
      'Outside the safe zone your stability drains and never regenerates',
      'Touching either extreme edge causes an instant fall',
      'Last as long as possible without falling off the plank',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react',
    reactComponentKey: 'PressurePlank',
    legacy: false,
    weight: 1,
    category: 'endurance',
    retired: false,
  },

  rainBarrelBalance: {
    key: 'rainBarrelBalance',
    title: 'Rain Barrel Balance',
    description: 'Align center-of-mass with target zone while water sloshes',
    instructions: [
      'Water sloshes inside a barrel',
      'Tilt your device to move the center of mass',
      'Keep the center aligned with the target zone',
      'Last as long as possible',
    ],
    metricKind: 'endurance',
    metricLabel: 'Time (s)',
    timeLimitMs: 0,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'rain-barrel-balance.js',
    legacy: true,
    weight: 1,
    category: 'endurance',
    retired: true,
  },

  memoryZipline: {
    key: 'memoryZipline',
    title: 'Memory Zipline',
    description: 'Remember and repeat zipline path sequence',
    instructions: [
      'Watch a zipline path sequence',
      'Memorize the route taken',
      'Replay the sequence by tapping platforms',
      'Sequences get longer each round',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Rounds',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'memory-zipline.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  swipeMaze: {
    key: 'swipeMaze',
    title: 'Swipe Maze',
    description: 'Navigate through a maze using swipe gestures',
    instructions: [
      'A maze is displayed on screen',
      'Swipe in a direction to move',
      'Avoid hitting walls',
      'Reach the exit as fast as possible',
    ],
    metricKind: 'time',
    metricLabel: 'Time (s)',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'lowerBetter',
    scoringParams: { targetMs: 5000, maxMs: 60000 },
    modulePath: 'swipe-maze.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  colorMatch: {
    key: 'colorMatch',
    title: 'Color Match',
    description: 'Match the exact shown color by mixing RGB values with precision',
    instructions: [
      'A named color swatch appears — study it carefully',
      'Adjust the Red, Green, and Blue sliders to recreate the exact color',
      'Your live accuracy % updates as you tune the sliders',
      'You can buy up to 2 hints total; in solo, each hint takes 5% off your final average score; in competition, each hint takes 5% off that round’s score',
      'Submit before the timer runs out — time-outs score 0 for that round',
      'After each of the first 4 rounds, every player tied for the lowest score is eliminated',
      'In the finale, only the exact top tie group advances to any needed rematch',
      'Standings add decimal places when needed so tied percentages are easier to read',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Accuracy %',
    timeLimitMs: 25_000,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react' as const,
    reactComponentKey: 'ColorMatch',
    legacy: false,
    weight: 1,
    category: 'arcade',
    retired: false,
  },

  socialStrings: {
    key: 'socialStrings',
    title: 'Social Strings',
    description: 'Identify players in alliances together',
    instructions: [
      'View a network of player connections',
      'Identify alliance groups',
      'Tap or connect players in the same alliance',
      'Complete the social network map',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Score',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'social-strings.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  logicLocks: {
    key: 'logicLocks',
    title: 'Vault Cracker',
    description: 'Crack the vault combination with as few attempts as possible.',
    instructions: [
      'Drag each tumbler vertically or tap its upper/lower half to set your 4-digit guess',
      'Tap the on-canvas "Test Combination" control to submit',
      '🟢 Green pip = right digit, right position',
      '🟡 Gold pip = right digit, wrong position',
      'Higher scores come from solving in fewer attempts and less elapsed time',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'CodeBreaker',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  snake: {
    key: 'snake',
    title: 'Serpentine',
    description: 'Guide your serpent to collect food, grab bonuses, and avoid danger.',
    instructions: [
      'Reach 1000 points to complete the run — fastest time wins',
      'Monochrome food silhouettes: fruit +25 pts · heart +75 pts · bug −20 pts',
      'Bonus and penalty food expire after 6 seconds — grab them or let them vanish',
      'Your serpent moves continuously — change direction using controls',
      'Avoid hitting walls or your own tail',
      'Runs resolve asynchronously — start independently, then wait for the full ranking reveal',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'SnakeGame',
    legacy: false,
    weight: 2,
    category: 'arcade',
    retired: false,
  },

  cardClash: {
    key: 'cardClash',
    title: 'Deck of Light',
    description: 'A rising memory tournament with tactical tools and a portrait-card duel.',
    instructions: [
      'Four rounds build from 8 to 20 tiles; the lowest scorer drops after round 3, then round 4 sends the top two to the finale',
      'Three tools are sampled from Peek, Shield, Bonus Bet, Keep Open and Replay for this attempt; choose one each round from the same offer as every contestant',
      'The top two share a player-portrait board in the finale; every matched pair scores one point',
      'A finalist keeps playing after each match and passes the turn after a miss; each finalist gets one Peek-or-Pass token',
      'Final pairs decide the winner, with rounds 1–4 totals breaking a tie',
    ],
    metricKind: 'points',
    metricLabel: 'Clash Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react' as const,
    reactComponentKey: 'HouseOfCards',
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  flashFlood: {
    key: 'flashFlood',
    title: 'Flash Flood',
    description: 'React to flash patterns quickly',
    instructions: [
      'Patterns flash briefly on screen',
      'Memorize the highlighted areas',
      'Tap the areas that were highlighted',
      'Complete multiple patterns',
    ],
    metricKind: 'time',
    metricLabel: 'Reaction (ms)',
    timeLimitMs: 45_000,
    authoritative: false,
    scoringAdapter: 'lowerBetter',
    scoringParams: { targetMs: 200, maxMs: 2000 },
    modulePath: 'flash-flood.js',
    legacy: true,
    weight: 1,
    category: 'arcade',
    retired: true,
  },

  gridLock: {
    key: 'gridLock',
    title: 'Grid Lock',
    description: 'Unlock grid patterns puzzle',
    instructions: [
      'A locked grid is presented',
      'Clues indicate which cells to toggle',
      'Tap cells to lock/unlock them',
      'Match the solution pattern',
    ],
    metricKind: 'hybrid',
    metricLabel: 'Score',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'grid-lock.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  keyMaster: {
    key: 'keyMaster',
    title: 'Key Master',
    description: 'Unlock sequences puzzle',
    instructions: [
      'A sequence lock is presented',
      'Determine the correct unlock pattern',
      'Input the pattern using buttons or keys',
      'Unlock the sequence',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Score',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'key-master.js',
    legacy: true,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  hangman: {
    key: 'hangman',
    title: 'Verdict Board',
    description:
      'A premium word-survival tournament where Eyeros buy information and wrong verdicts crack the window.',
    instructions: getVerdictBoardRules(),
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'HangmanChallenge',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  tiltLabyrinth: {
    key: 'tiltLabyrinth',
    title: 'Tilt Labyrinth',
    description: 'Guide a ball through a maze as fast as possible',
    instructions: [
      'Use arrow keys / WASD, drag, or supported device tilt to move the ball',
      'Find the key, unlock the gate, then reach the goal',
      'There is no time limit - take as long as you need to finish',
      'Each hazard hit adds 3 seconds to your completion time',
      'Lowest adjusted time wins',
    ],
    metricKind: 'time',
    metricLabel: 'Time (s)',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'TiltLabyrinth',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  threeDigitsQuiz: {
    key: 'threeDigitsQuiz',
    title: 'Number Trivia',
    description: 'Answer number trivia, survive the qualifiers, and win the final duel.',
    instructions: [
      'Five qualifying rounds are played with a scoreboard after each round',
      'Every question begins with 3 seconds of shared reading time before response timing starts',
      'Enter a whole-number answer and use the higher/lower hints to narrow it down',
      'Rounds 1–4 eliminate the lowest player; round 5 keeps the top two and all cutoff ties',
      'Finalists receive 3 lives; the weakest answer loses one life until one player remains',
      'Accuracy comes first in the final, and response time breaks otherwise equal answers',
    ],
    metricKind: 'hybrid',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react',
    reactComponentKey: 'NumberTrivia',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: false,
  },

  capitalization: {
    key: 'capitalization',
    title: 'Capitalization',
    description: 'A globe-spinning tournament of capital city trivia.',
    instructions: [
      'The globe spins and lands on one of three randomly selected continents.',
      'Answer the capital city for three countries on that continent.',
      'You have unlimited attempts, but faster first-try answers score much higher.',
      'You may skip any country for zero points.',
      'After questions 3 and 6, roughly 30% of the lowest-scoring AI players are eliminated.',
      'Question 9 is the finale, and the highest surviving score is crowned LOH.',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'Capitalization',
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: false,
  },

  tetris: {
    key: 'tetris',
    title: 'Fit Me In',
    description: 'Drop and fit the falling pieces together to clear lines and score big!',
    instructions: [
      'Pieces fall from the top of the screen',
      'Move pieces left or right',
      'Rotate pieces to fit spaces',
      'Complete horizontal lines to clear them',
      'Hard-drop for bonus points (Space / ⬇ button)',
      'Hold a piece for later (C / HOLD button)',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'Tetris',
    legacy: false,
    weight: 2,
    category: 'logic',
    retired: true,
    survivalModeEligible: true,
  },

  travelingDots: {
    key: 'travelingDots',
    title: 'Traveling Dots',
    description:
      'Plan the optimal route through all required nodes — collect bonuses and avoid hazards!',
    instructions: [
      'Tap nodes one by one to build your route',
      'Visit ALL blue required nodes before tapping the purple Finish',
      'Gold ⭐ bonus nodes add points — plan whether the detour is worth it',
      'Red ⚠ hazard nodes deduct points — avoid them if you can',
      'A faster, more efficient path earns bonus points',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 90_000,
    authoritative: false,
    scoringAdapter: 'raw',
    implementation: 'react' as const,
    reactComponentKey: 'TravelingDots',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: true,
  },

  minesweeps: {
    key: 'minesweeps',
    title: 'Minesweeps',
    description: 'Classic minesweeper puzzle',
    instructions: [
      'Tap cells to reveal them',
      'Numbers show how many mines are adjacent',
      'Use logic to determine mine locations',
      'Flag suspected mines (long press)',
    ],
    metricKind: 'accuracy',
    metricLabel: 'Score',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react' as const,
    reactComponentKey: 'Minesweeps',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
  },

  laserPantryDash: {
    key: 'laserPantryDash',
    title: 'Laser Pantry Dash',
    description: 'Dodge lasers and collect recipe ingredients',
    instructions: [
      'Lasers sweep across the pantry floor',
      'Swipe to dodge and move your character',
      'Collect ingredient items scattered around',
      'Avoid getting hit — collect as many as possible',
    ],
    metricKind: 'points',
    metricLabel: 'Items',
    timeLimitMs: 45_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'laser-pantry-dash.js',
    legacy: true,
    weight: 1,
    category: 'arcade',
    retired: true,
  },

  confettiCannon: {
    key: 'confettiCannon',
    title: 'Confetti Cannon',
    description: 'Tap targets quickly while avoiding decoys',
    instructions: [
      'Confetti bursts and targets appear on screen',
      'Tap real targets — avoid decoys',
      'Correct taps earn points, wrong taps lose them',
      'Score as many points as possible',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 30_000,
    authoritative: false,
    scoringAdapter: 'raw',
    modulePath: 'confetti-cannon.js',
    legacy: true,
    weight: 1,
    category: 'arcade',
    retired: true,
  },

  buzzerSprintRelay: {
    key: 'buzzerSprintRelay',
    title: 'Buzzer Sprint Relay',
    description: 'Memorize and repeat buzzer sequences quickly',
    instructions: [
      'A buzzer sequence is played',
      'Memorize the order of buzzers',
      'Repeat the sequence as fast as possible',
      'Multiple rounds with increasing complexity',
    ],
    metricKind: 'time',
    metricLabel: 'Time (s)',
    timeLimitMs: 60_000,
    authoritative: false,
    scoringAdapter: 'lowerBetter',
    scoringParams: { targetMs: 3000, maxMs: 60000 },
    modulePath: 'buzzer-sprint-relay.js',
    legacy: true,
    weight: 1,
    category: 'arcade',
    retired: true,
  },

  dontGoOver: {
    key: 'dontGoOver',
    title: "Don't go over",
    description: 'Make the closest estimate without going over the correct answer.',
    instructions: [
      'Enter your estimate without exceeding the correct answer.',
      'Going over puts you at risk; otherwise the least accurate valid estimate can be eliminated.',
      'When only a few contestants remain, the game becomes a head-to-head final.',
      'Be the last contestant standing to win.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'ClosestWithoutGoingOver',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: false,
  },

  blackjackTournament: {
    key: 'blackjackTournament',
    title: 'Blackjack Tournament',
    description: 'Play blackjack duels: get close to 21 without going over.',
    instructions: [
      'Choose whether to take another card or hold your hand.',
      'Get closer to 21 than your opponent without busting to win a duel.',
      'Strong results carry you through the early tournament and into the finals.',
      'Keep winning head-to-head duels to become champion.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BlackjackTournament',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'arcade',
    retired: false,
  },

  riskWheel: {
    key: 'riskWheel',
    title: 'Risk Wheel',
    description: 'Spin for points, bank a good result, and avoid the risky wheel outcomes.',
    instructions: [
      'Spin the wheel to build a round score.',
      'Choose when to bank your score and when to risk another spin.',
      'Some wheel spaces help, while others can end your turn or wipe out a score.',
      'Low scorers are eliminated as the competition progresses.',
      'Finish with the strongest result to win.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'RiskWheel',
    providesLiveRoster: true,
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'arcade',
    retired: false,
  },

  riskWheelAbyss: {
    key: 'riskWheelAbyss',
    title: 'Risk Wheel: Abyss',
    description: 'Spin for a balance, pass it to another contestant, and survive the Abyss.',
    instructions: [
      'Spin up to three times or bank your balance early. VOID erases your balance and ends the turn. STOP ends the turn without changing the balance.',
      'After spinning, pass your entire balance to one other contestant. Gains and debts both transfer. All handoffs settle together.',
      'The lowest balance is eliminated. If there is a tie at the bottom, only the tied contestants enter a one-spin playoff.',
      'In a playoff, VOID scores zero and negative spins score lower. A tie for the lowest spin repeats with those still tied.',
      'Each new round starts at zero. The last contestant standing wins.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Balance',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'RiskWheelAbyss',
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 2,
    maxPlayers: 16,
  },

  wildcardWestern: {
    key: 'wildcardWestern',
    title: 'Wildcard Western',
    description: 'Draw cards, face off in a high-noon duel — last sheriff standing wins!',
    instructions: [
      'Each player draws a secret numbered wildcard',
      'Lowest and highest cards face off in a showdown',
      'Be first to buzz and answer correctly to survive',
      "Wrong answer or timeout and you're eliminated",
      'Choose who faces the next showdown — last player standing wins!',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'WildcardWestern',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'trivia',
    retired: false,
  },

  castleRescue: {
    key: 'castleRescue',
    title: 'Find Your Twin',
    description:
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Twin brothers Benny and Lenny went for a night walk through South Park, but somewhere along the way Lenny disappeared. Benny refuses to leave without him and must find his brother before time runs out.',
    instructions: [
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Benny and Lenny are twin brothers who set out together for a quiet night walk.',
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Lenny is now lost somewhere in South Park, with the night growing late.',
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Help Benny reunite with Lenny before their time runs out.',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 150_000,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 5000 },
    implementation: 'react',
    reactComponentKey: 'CastleRescue',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    premiumReplacementKey: 'castleRescueRemastered',
  },

  castleRescueRemastered: {
    key: 'castleRescueRemastered',
    title: 'Find Your Twin',
    description:
      'Twin brothers Benny and Lenny went for a night walk through South Park, but somewhere along the way Lenny disappeared. Benny refuses to leave without him and must find his brother before time runs out.',
    instructions: [
      'Benny and Lenny are twin brothers who set out together for a quiet night walk.',
      'Lenny is now lost somewhere in South Park, with the night growing late.',
      'Help Benny reunite with Lenny before their time runs out.',
      'VIP access adds premium graphics and richer visual effects while preserving the original game.',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 150_000,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 5000 },
    implementation: 'react',
    reactComponentKey: 'CastleRescueRemastered',
    legacy: false,
    weight: 0,
    category: 'logic',
    retired: false,
    vipOnly: true,
  },

  castleRescue2: {
    key: 'castleRescue2',
    // i18n-ignore: Official English minigame title and canonical registry fallback.
    title: 'Find Your Twin 2: Lost Again',
    description:
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Benny and Lenny travelled to Romania to visit an old castle, but before closing time Lenny vanished somewhere inside its halls. Benny must find his brother before the castle closes for the night.',
    instructions: [
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'The twins came to Romania for a castle visit they would never forget.',
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Lenny is lost inside, and closing time is getting dangerously close.',
      // i18n-ignore: Canonical English registry fallback for an English-only minigame rules surface.
      'Help Benny find Lenny before the castle doors close for the night.',
    ],
    metricKind: 'points',
    // i18n-ignore: Canonical English registry metric label shared by existing minigames.
    metricLabel: 'Score',
    timeLimitMs: 150_000,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 5000 },
    implementation: 'react',
    reactComponentKey: 'CastleRescue2',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    premiumReplacementKey: 'castleRescue2Remastered',
  },

  castleRescue2Remastered: {
    key: 'castleRescue2Remastered',
    title: 'Find Your Twin 2: Lost Again',
    description:
      'Benny and Lenny travelled to Romania to visit an old castle, but before closing time Lenny vanished somewhere inside its halls. Benny must find his brother before the castle closes for the night.',
    instructions: [
      'The twins came to Romania for a castle visit they would never forget.',
      'Lenny is lost inside, and closing time is getting dangerously close.',
      'Help Benny find Lenny before the castle doors close for the night.',
      'VIP access adds premium graphics and richer visual effects while preserving the original game.',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 150_000,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 5000 },
    implementation: 'react',
    reactComponentKey: 'CastleRescue2Remastered',
    legacy: false,
    weight: 0,
    category: 'logic',
    retired: false,
    vipOnly: true,
  },

  glass_bridge_brutal: {
    key: 'glass_bridge_brutal',
    title: 'The Crystal Path',
    description: 'Choose your way across a crystal path and make it further than your rivals.',
    instructions: [
      'At each row, choose the crystal platform you think will hold.',
      'A wrong choice ends your run, so every step matters.',
      'Use any available expert help carefully—it can come with a trade-off.',
      'Cross the path fastest, or make the deepest run, to win.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Placement',
    timeLimitMs: 160_000,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'GlassBridge',
    providesLiveRoster: true,
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'endurance',
    retired: false,
  },

  crystal_path_shattered: {
    key: 'crystal_path_shattered',
    title: 'Crystal Path: Infinity',
    description:
      'Push deeper into the endless crystal runway, trust your instincts, and outlast every other run.',
    instructions: [
      'Everyone makes one uninterrupted run from start to finish — no turn swapping, just momentum.',
      'Every row is a live call between two crystal tiles, and one bad read can change the whole climb.',
      'Wrong steps chip away at your stability, so survive the pressure and stay moving as long as you can.',
      'Mystery crystals and limited visions can flip the run when you need a comeback or a clutch gamble.',
      'The deepest surviving climb wins, with leftover stability breaking the closest finishes.',
    ],
    resultMode: 'placement',
    metricKind: 'accuracy',
    metricLabel: 'Placement',
    timeLimitMs: 160_000,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'CrystalPathShattered',
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'endurance',
    retired: false,
  },

  rescueTheKing: {
    key: 'rescueTheKing',
    title: 'Rescue the King',
    description: 'Clear the match board before the rising water reaches the king.',
    instructions: [
      'Swap adjacent tiles to make matches of identical symbols.',
      'Matched tiles are removed — remaining tiles fall downward.',
      'Destroy crates and stone blockers by matching tiles next to them.',
      'Clear the board before time runs out to rescue the king.',
      'Create cascades and larger combos to improve your score.',
    ],
    metricKind: 'points',
    metricLabel: 'Score',
    timeLimitMs: 180_000,
    authoritative: false,
    scoringAdapter: 'raw',
    scoringParams: { minRaw: 0, maxRaw: 8000 },
    implementation: 'react',
    reactComponentKey: 'RescueTheKing',
    legacy: false,
    // Retired failed prototype; keep its implementation available for history,
    // but exclude it from active challenge selection and release certification.
    weight: 0,
    category: 'logic',
    retired: true,
  },

  trapAuction: {
    key: 'trapAuction',
    title: 'Trap Auction',
    description: 'Bid secretly, manage your funds, and avoid the lowest bid.',
    instructions: [
      'Each round, secretly choose how much to bid.',
      'Once bids lock, the important results are revealed while some information stays hidden.',
      'The lowest bidder is eliminated; a tie can put every tied bidder in danger.',
      'Every bid comes out of your available funds, so balance safety against saving resources.',
      'Last player standing wins!',
    ],
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'TrapAuction',
    providesLiveRoster: true,
    legacy: false,
    weight: 2,
    category: 'logic',
    retired: false,
    minPlayers: 8,
  },

  gridOfLuck: {
    key: 'gridOfLuck',
    title: 'Grid of Luck',
    description: 'Open ritual boxes, gain power, and outlast your rivals in the chamber.',
    instructions: [
      'Take turns opening sealed boxes to reveal benefits, setbacks, and special powers.',
      'Powers resolve immediately — if a power needs a target, choose a valid player before the ritual continues.',
      'Protection can block a harmful effect, but only when it is active.',
      'Running out of LP eliminates you from the contest.',
      'Be the last player standing, or finish with the strongest LP total when the grid ends.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'LP',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'GridOfLuck',
    providesLiveRoster: true,
    legacy: false,
    weight: 0,
    category: 'logic',
    retired: true,
    minPlayers: 2,
    maxPlayers: 5,
  },

  mysticChamber: {
    key: 'mysticChamber',
    title: 'Mystic Chamber',
    description:
      'Play six social strategy rounds: build Power, protect allies, and outmaneuver rivals.',
    instructions: [
      'The game lasts six rounds. Everyone starts with 500 Power, takes one scheduled turn per round, and the starting player rotates.',
      'Each turn offers three changing powers and a Forbidden Box with three openings shared across the match.',
      'Powers can build Power, protect a player, or turn the tide between rivals. The choices and any target preview appear on the board.',
      'The Forbidden Box bends the rules with protection, rival curses, stolen or exchanged Power, a possible Power wipe, or execution.',
      'Human choices always require your input. Auto-advance only moves past AI results. An eliminated player can watch the remaining turns or skip to the results.',
      'Sharing and protection can build goodwill; attacks can strain relationships. Each pair of players can shift relationship at most once this match.',
      'Highest final Power wins. A tie goes to higher net Power gained in Round 6; if still tied, the chamber draws unique sigils to choose one winner.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Power',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'MysticChamber',
    providesLiveRoster: true,
    legacy: false,
    weight: 2,
    category: 'logic',
    retired: false,
    minPlayers: 2,
    maxPlayers: 5,
  },

  bigSpender: {
    key: 'bigSpender',
    title: 'Big Spender: Broke or Boom',
    description: 'Open wallets, spend toward zero, and lock in before a bomb ruins your run.',
    instructions: [
      'Open wallets and try to finish as close to zero as possible without hitting a bomb.',
      'When the option appears, choose whether to lock in your result or keep opening wallets.',
      'Early rounds use private boards; the finalists share the decisive board.',
      'Any available second-chance option gives you one last decision after a bomb.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BigSpender',
    legacy: false,
    weight: 0,
    category: 'arcade',
    retired: true,
  },

  chainOfGreed: {
    key: 'chainOfGreed',
    title: 'Chain of Greed',
    description:
      'Choose a tense shared-chain contest with evidence-based votes or a timed Solo Rush with double-or-nothing stakes.',
    instructions: [
      'Choose Shared Chain or Solo Rush before the game begins.',
      'Shared Chain: contestants call higher or lower on the same revealed number. A correct call climbs the chain.',
      'Banking secures the current pot and resets the chain, but you must still guess this turn.',
      'A miss, including an equal number, breaks the chain. One Safety token can recover half the active pot once per match.',
      'Watch opponents’ calls and results, then vote contestants out after each shared-chain round.',
      'The remaining contestants each build an individual chain for 30 seconds. The highest final score wins the prize pool.',
      'Solo Rush: each player gets one minute to build a personal Round Bank. Pawn the whole bank before a guess to double it on a hit; a miss clears it and resets the chain. The lowest Round Bank is eliminated each round.',
    ],

    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Influence',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'ChainOfGreed',
    providesLiveRoster: true,
    premiumExperience: 'presentation',
    legacy: false,
    weight: 2,
    category: 'logic',
    retired: false,
  },
  batteryLow: {
    key: 'batteryLow',
    title: 'Battery Low',
    description:
      'Choose a reserve battery, open the rack, and decide whether to take the bank offer.',
    instructions: [
      'Choose a reserve battery and keep it sealed while you open the rest of the rack.',
      'After each stage, the Bank makes an offer based on the charges still hidden and its current personality.',
      'Once per game you may counteroffer, but the Bank can raise, hold, or cut its offer.',
      'Rare Bank conditions can offer insurance, a blind Reserve swap, or a boosted non-negotiable pressure offer.',
      'Accept an offer to lock in your charge, or reject it to keep playing.',
      'If you play to the end, your reserve battery decides the final charge; active insurance can protect a 25% minimum.',
      'In ordinary house-vote formats, Power and Blackout cells each rank as 50%: Power doubles your next eligible eviction vote, while Blackout skips it.',
      'Unused special effects expire after two ordinary eviction cycles.',
      'The strongest final charge wins.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Charge %',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'BatteryLow',
    legacy: false,
    weight: 2,
    category: 'logic',
    retired: false,
  },

  houseOfDarkness: {
    key: 'houseOfDarkness',
    title: 'Deck of Darkness',
    description:
      'A dangerous survival spinoff where memory, charms and rising damage decide who lasts.',
    instructions: [
      'Choose a six-round Depth Run or an Endless descent that ends with one survivor.',
      'Pick one of three contextual charms before each board; rivals choose from the same offers.',
      'Each descent brings a changing omen, larger boards up to 8 pairs and more dangerous mistakes.',
      'Heal, Shield, Bargain, Peek, Curse, Cleanse and Last Chance reward different situations.',
      'In Endless, the final two play portrait cards; Curse effects and lifespan are shown between boards.',
      'In Depth Run, the highest remaining lifespan wins after round six.',
    ],
    resultMode: 'placement',
    metricKind: 'endurance',
    metricLabel: 'Placement',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'HouseOfDarkness',
    providesLiveRoster: true,
    premiumExperience: 'presentation',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 2,
  },

  rockPaperScissors: {
    key: 'rockPaperScissors',
    title: 'Rock, Paper, Scissors',
    // i18n-ignore: English minigame rules fallback.
    description: 'Survive the duels and finish with the most Eyeros to win the arena.',
    instructions: [
      // i18n-ignore: English minigame rules fallback.
      'Everyone starts with 100 Eyeros and three lives. Each pair meets once while both contestants are still in.',
      // i18n-ignore: English minigame rules fallback.
      'Choose your hand and seal a stake of at least 5 Eyeros. If you have less than 5, stake what you have. With 0 Eyeros, you can still play.',
      // i18n-ignore: English minigame rules fallback.
      'Win to double your own stake. A draw returns both stakes. A loss costs your stake and one life.',
      // i18n-ignore: English minigame rules fallback.
      'On your last life, you can buy one life for 50 Eyeros before sealing. Lose your final life and the winner takes your remaining Eyeros.',
      // i18n-ignore: English minigame rules fallback.
      'The last survivor wins immediately. Otherwise, survivors rank by Eyeros, then lives, wins, and fewer losses.',
      // i18n-ignore: English minigame rules fallback.
      'Players still tied for first enter a no-stakes knockout showdown. Drawn showdown hands are replayed.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Eyeros',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'RockPaperScissors',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 5,
    maxPlayers: 8,
  },
  lastLight: {
    key: 'lastLight',
    title: 'The Last Light',
    // i18n-ignore: English minigame rules fallback.
    description: 'Give your protection to another contestant and keep your own flames alive.',
    instructions: [
      // i18n-ignore: English minigame rules fallback.
      'Start with three flames. Each ballot, secretly protect one other active contestant.',
      // i18n-ignore: English minigame rules fallback.
      'You cannot protect the same contestant two ballots in a row.',
      // i18n-ignore: English minigame rules fallback.
      'Before a ballot, you can give one of your flames to someone who has one left, provided you have at least two.',
      // i18n-ignore: English minigame rules fallback.
      'Each contestant can receive one flame per ballot. If several offers arrive, one is drawn and the other donors keep their flames.',
      // i18n-ignore: English minigame rules fallback.
      'Receiving at least one vote protects all your flames. Receiving none costs one flame. At zero, you are out.',
      // i18n-ignore: English minigame rules fallback.
      'With three left, tied leaders go to dice. With two left or after eight ballots, most flames wins, with dice for a tie.',
      // i18n-ignore: English minigame rules fallback.
      'In a dice finale, claim a unique face. The first roll to land on a claimed face names the winner.',
    ],
    resultMode: 'placement',
    metricKind: 'endurance',
    metricLabel: 'Flames',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'LastLight',
    providesLiveRoster: true,
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 5,
    maxPlayers: 8,
  },
  gatesOfTheEye: {
    key: 'gatesOfTheEye',
    title: 'Bigg Gates',
    description:
      'Choose among four shifting doors, keep a survival streak for bonus points, and outscore the other players.',
    instructions: [
      'Everyone starts with 3 lives. Each round offers four doors with different points and collapse chances.',
      'Pick one door. Once everyone has chosen, the Eye selects exactly one door to collapse using that round’s displayed odds.',
      'Everyone who chose the collapsed door loses one life, scores nothing, and resets their streak. Everyone else scores the door’s points plus any streak bonus they have earned.',
      'Your second consecutive safe crossing adds a 10% bonus to that door’s points. Each later safe crossing adds 5 percentage points to the bonus.',
      'If you reach 0 lives, you are eliminated. Your points stay banked.',
      'A tied all-player collapse restores one life to the whole final group. A unique highest score in an all-player collapse wins.',
      'The last player standing wins. If several players remain after Round 10, highest score wins; a tie continues into overtime.',
    ],
    resultMode: 'placement',
    metricKind: 'points',
    metricLabel: 'Points',
    timeLimitMs: 0,
    authoritative: true,
    scoringAdapter: 'authoritative',
    implementation: 'react',
    reactComponentKey: 'GatesOfTheEye',
    legacy: false,
    weight: 1,
    category: 'logic',
    retired: false,
    minPlayers: 2,
    maxPlayers: 16,
  },
}

// ─── Helper functions ─────────────────────────────────────────────────────────

/** Return all game entries (including retired). */
export function getAllGames(): GameRegistryEntry[] {
  return Object.values(REGISTRY)
}

/** Return the entry for a specific game key, or undefined if not found. */
export function getGame(key: string): GameRegistryEntry | undefined {
  return REGISTRY[key]
}

/**
 * Pick a random non-retired game deterministically using the provided seed.
 * Games are selected weighted by their `weight` field.
 *
 * @param seed     - Mulberry32 seed for deterministic selection.
 * @param opts.category - Optional category filter.
 * @param opts.excludeKeys - Keys to exclude from the pool.
 */
export function pickRandomGame(
  seed: number,
  opts: { category?: GameCategory; excludeKeys?: string[] } = {}
): GameRegistryEntry {
  const pool = getPoolByFilter({
    retired: false,
    category: opts.category,
    excludeKeys: opts.excludeKeys,
  })

  if (pool.length === 0) {
    // Fallback: any non-retired game
    const fallback = getAllGames().find((g) => !g.retired)
    if (!fallback) throw new Error('[registry] No games available')
    return fallback
  }

  // Build a weighted array of keys
  const weighted: GameRegistryEntry[] = []
  for (const entry of pool) {
    for (let i = 0; i < entry.weight; i++) {
      weighted.push(entry)
    }
  }

  const rng = mulberry32(seed >>> 0)
  const idx = Math.floor(rng() * weighted.length)
  return weighted[idx]
}

/**
 * Return game entries matching the given filter criteria.
 */
export function getPoolByFilter(filter: {
  retired?: boolean
  category?: GameCategory
  excludeKeys?: string[]
  /** Include VIP-only replacements only when explicitly requested. */
  vipOnly?: boolean
}): GameRegistryEntry[] {
  return getAllGames().filter((g) => {
    if (filter.retired !== undefined && g.retired !== filter.retired) return false
    if (g.vipOnly && filter.vipOnly !== true) return false
    if (filter.category && g.category !== filter.category) return false
    if (filter.excludeKeys?.includes(g.key)) return false
    return true
  })
}
