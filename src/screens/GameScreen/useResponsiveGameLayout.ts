import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

export type GameLayoutSize = 'phone-small' | 'phone-medium' | 'phone-large'

export type ResponsiveRosterMode = 'normal' | 'compact-small' | 'scroll'
export type RosterHeaderMode = 'tv-chip' | 'persistent'
export type SurvivorStandoutLayoutMode = 'full-card' | 'compact-strip' | 'mini-chip'
export type BottomControlsMode = 'normal' | 'compact'

type GameCssVars = CSSProperties & Record<string, string>

export interface ResponsiveGameLayoutBudget {
  layoutSize: GameLayoutSize
  baseRosterMode: Exclude<ResponsiveRosterMode, 'scroll'>
  rosterMode: ResponsiveRosterMode
  rosterHeaderMode: RosterHeaderMode
  bottomControlsMode: BottomControlsMode
  compactRoster: boolean
  sideBySide: boolean
  avatarTileSize: number
  rosterGap: number
  tvLogRows: number
  survivorStandoutMode: SurvivorStandoutLayoutMode
  cssVars: GameCssVars
  debugEnabled: boolean
  debugLabel: string
  shellMaxWidth: number
  revision: number
  signature: string
}

export interface ResponsiveGameLayoutInput {
  viewportWidth: number
  viewportHeight: number
  stageWidth: number
  stageHeight: number
  rosterWidth?: number
  rosterHeight?: number
  sideBySide?: boolean
  safeTop: number
  safeBottom: number
  navHeight: number
  dockHeight: number
  hasDock: boolean
  /** The game screen replaces the app navbar with its integrated action rail. */
  unifiedActionRail?: boolean
  playerCount: number
  userCompactRoster: boolean
  inlineLogVisible: boolean
  isAndroidLike?: boolean
  debugEnabled?: boolean
  revision?: number
}

const DEFAULT_NAV_HEIGHT = 60
const COMPACT_NAV_HEIGHT = 46
const DEFAULT_PHONE_WIDTH = 390
const DEFAULT_PHONE_HEIGHT = 780
const DEFAULT_DOCK_RATIO = 220 / 980
const ACTION_RAIL_SHELL_WIDTH_RATIO = 924 / 980
const ACTION_RAIL_SHELL_TOP_INSET_RATIO = 50 / 220
const COMPACT_DOCK_SCALE = 0.9
const NORMAL_DOCK_GAP = 8
const COMPACT_DOCK_GAP = 8
const ROSTER_COLUMNS = 4
const ROSTER_GAP = 5
const WIDE_ROSTER_GAP = 10
const GAME_INLINE_PADDING = 24
const ROSTER_INLINE_PADDING = 0
// The persistent label row measures 33px and owns an 8px bottom rhythm before
// the first avatar row. Budget both pieces so residual-fill math cannot push
// the final row underneath the visible dock shell.
const ROSTER_HEADER_HEIGHT = 41
const GAME_VERTICAL_PADDING = 8
const GAME_SECTION_GAPS = 8
const MOBILE_TV_LOG_ROW_HEIGHT = 32
const WIDE_TV_LOG_ROW_HEIGHT = 36
const TV_CHROME_HEIGHT = 88
const MAX_INLINE_TV_LOG_ROWS = 3
const AUTO_TV_LOG_RESERVE = 12
const MAX_AVATAR_TILE_HEIGHT_RATIO = 1.28
const PHONE_SMALL_MAX_TV_VIEWPORT_EXPANSION = 32
const PHONE_MEDIUM_MAX_TV_VIEWPORT_EXPANSION = 48
const PHONE_LARGE_MAX_TV_VIEWPORT_EXPANSION = 64
const SHORT_ROSTER_MAX_PLAYERS = ROSTER_COLUMNS * 2
const SURVIVOR_STANDOUT_GAP_ALLOWANCE = 10
const SURVIVOR_FULL_STANDOUT_MIN_SPACE = 72
const SURVIVOR_COMPACT_STANDOUT_MIN_SPACE = 34
const SURVIVOR_FULL_STANDOUT_HEIGHT = 74
const SURVIVOR_COMPACT_STANDOUT_HEIGHT = 48
const SURVIVOR_MINI_STANDOUT_HEIGHT = 28

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function roundPx(value: number) {
  return Math.max(0, Math.round(value))
}

function readPx(value: string | null | undefined) {
  if (!value) return 0
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function estimateDockHeight(stageWidth: number) {
  const visibleRailWidth = Math.max(0, Math.min(stageWidth, 480) - GAME_INLINE_PADDING)
  const dockWidth = visibleRailWidth / ACTION_RAIL_SHELL_WIDTH_RATIO
  return dockWidth * DEFAULT_DOCK_RATIO
}

function resolveLayoutSize(width: number, height: number): GameLayoutSize {
  if (height < 700 || width < 360) return 'phone-small'
  if (height < 840) return 'phone-medium'
  return 'phone-large'
}

function resolveSurvivorStandoutMode(options: {
  layoutSize: GameLayoutSize
  rosterMode: ResponsiveRosterMode
  extraAfterBaseRoster: number
}): SurvivorStandoutLayoutMode {
  if (options.rosterMode === 'scroll' || options.layoutSize === 'phone-small') {
    return 'mini-chip'
  }
  if (options.extraAfterBaseRoster >= SURVIVOR_FULL_STANDOUT_MIN_SPACE) {
    return 'full-card'
  }
  if (options.extraAfterBaseRoster >= SURVIVOR_COMPACT_STANDOUT_MIN_SPACE) {
    return 'compact-strip'
  }
  return 'mini-chip'
}

function getSurvivorStandoutHeight(mode: SurvivorStandoutLayoutMode) {
  switch (mode) {
    case 'full-card':
      return SURVIVOR_FULL_STANDOUT_HEIGHT
    case 'compact-strip':
      return SURVIVOR_COMPACT_STANDOUT_HEIGHT
    case 'mini-chip':
    default:
      return SURVIVOR_MINI_STANDOUT_HEIGHT
  }
}

function resolveAdaptiveTvLogRows(extraAfterFeature: number, rowHeight: number) {
  return clamp(1 + Math.floor(extraAfterFeature / rowHeight), 1, MAX_INLINE_TV_LOG_ROWS)
}

function resolveAutomaticTvLogRows(extraAfterFeature: number, rowHeight: number) {
  const rowBudget = Math.max(0, extraAfterFeature - AUTO_TV_LOG_RESERVE)
  return clamp(Math.floor(rowBudget / rowHeight), 0, MAX_INLINE_TV_LOG_ROWS)
}

function resolveTvViewportExpansionLimit(layoutSize: GameLayoutSize) {
  switch (layoutSize) {
    case 'phone-small':
      return PHONE_SMALL_MAX_TV_VIEWPORT_EXPANSION
    case 'phone-medium':
      return PHONE_MEDIUM_MAX_TV_VIEWPORT_EXPANSION
    case 'phone-large':
    default:
      return PHONE_LARGE_MAX_TV_VIEWPORT_EXPANSION
  }
}

function buildDebugLabel(
  input: ResponsiveGameLayoutInput,
  budget: {
    layoutSize: GameLayoutSize
    baseRosterMode: Exclude<ResponsiveRosterMode, 'scroll'>
    rosterMode: ResponsiveRosterMode
    rosterHeaderMode: RosterHeaderMode
    bottomControlsMode: BottomControlsMode
    tvLogRows: number
    survivorStandoutMode: SurvivorStandoutLayoutMode
    effectiveSafeTop: number
    dockClearance: number
    navHeight: number
    rosterMaxHeight: number
  }
) {
  return [
    `${Math.round(input.viewportWidth)}x${Math.round(input.viewportHeight)}`,
    `stage ${Math.round(input.stageWidth)}x${Math.round(input.stageHeight)}`,
    `safe ${Math.round(budget.effectiveSafeTop)}/${Math.round(input.safeBottom)}`,
    `nav ${Math.round(budget.navHeight)}`,
    `dock ${Math.round(budget.dockClearance)}`,
    `controls ${budget.bottomControlsMode}`,
    `tv rows ${budget.tvLogRows}`,
    `standout ${budget.survivorStandoutMode}`,
    `roster ${budget.baseRosterMode}->${budget.rosterMode}/${budget.rosterHeaderMode} ${Math.round(budget.rosterMaxHeight)}`,
    budget.layoutSize,
  ].join(' | ')
}

export function computeResponsiveGameLayout(
  input: ResponsiveGameLayoutInput
): ResponsiveGameLayoutBudget {
  const viewportWidth = input.viewportWidth || input.stageWidth || DEFAULT_PHONE_WIDTH
  const viewportHeight = input.viewportHeight || input.stageHeight || DEFAULT_PHONE_HEIGHT
  const stageWidth = input.stageWidth || Math.min(viewportWidth, DEFAULT_PHONE_WIDTH)
  const stageHeight = input.stageHeight || viewportHeight
  const layoutSize = resolveLayoutSize(viewportWidth, viewportHeight)
  // Safe insets are measured by the platform (or CSS env() in a browser).
  // Do not infer a cutout from the Android user agent: that added a 44px dead
  // band above the game on ordinary devices such as Pixel XL.
  const effectiveSafeTop = input.safeTop
  const measuredNavHeight = input.unifiedActionRail
    ? input.safeBottom
    : input.navHeight || DEFAULT_NAV_HEIGHT + input.safeBottom
  const normalNavContentHeight = input.unifiedActionRail
    ? 0
    : Math.max(DEFAULT_NAV_HEIGHT, measuredNavHeight - input.safeBottom)
  const compactNavContentHeight = Math.min(normalNavContentHeight, COMPACT_NAV_HEIGHT)
  const normalNavHeight = normalNavContentHeight + input.safeBottom
  const compactNavHeight = compactNavContentHeight + input.safeBottom
  const estimatedDockHeight = estimateDockHeight(stageWidth)
  const measuredDockHeight = input.dockHeight || estimatedDockHeight
  const baselineDockHeight = Math.max(measuredDockHeight, estimatedDockHeight)
  const normalDockHeight = input.hasDock ? baselineDockHeight : 0
  const compactDockHeight = input.hasDock
    ? input.unifiedActionRail
      ? baselineDockHeight
      : Math.max(56, baselineDockHeight * COMPACT_DOCK_SCALE)
    : 0
  // The SVG viewBox includes transparent space above its visible capsule for
  // the raised Play button. Reserve only up to the capsule's real top edge;
  // otherwise that transparent inset is incorrectly added to the gap below
  // the roster. The two explicit gaps then mirror the TV-to-roster rhythm.
  const normalDockClearance = input.hasDock
    ? normalDockHeight * (1 - ACTION_RAIL_SHELL_TOP_INSET_RATIO) + NORMAL_DOCK_GAP * 2
    : 0
  const compactDockClearance = input.hasDock
    ? compactDockHeight * (1 - ACTION_RAIL_SHELL_TOP_INSET_RATIO) + COMPACT_DOCK_GAP * 2
    : 0
  // The integrated dock lives inside the stage. Its home-gesture inset must
  // come out of the roster budget rather than being added back as navbar space.
  const measuredStageAndNavHeight = stageHeight + (input.unifiedActionRail ? 0 : measuredNavHeight)
  const normalStageHeight = Math.max(0, measuredStageAndNavHeight - normalNavHeight)
  const compactStageHeight = Math.max(0, measuredStageAndNavHeight - compactNavHeight)
  const shellMaxWidth = 480
  const cabinetMaxHeight = Math.max(0, viewportHeight - effectiveSafeTop - input.safeBottom)

  const rosterContentWidth = Math.max(
    240,
    input.rosterWidth ??
      Math.min(stageWidth, shellMaxWidth) - GAME_INLINE_PADDING - ROSTER_INLINE_PADDING
  )
  const rosterColumns = ROSTER_COLUMNS
  const rosterGap = input.sideBySide ? WIDE_ROSTER_GAP : ROSTER_GAP
  const tileWidth = (rosterContentWidth - rosterGap * (rosterColumns - 1)) / rosterColumns
  const normalTileMax = input.unifiedActionRail
    ? tileWidth
    : layoutSize === 'phone-large' && (viewportHeight >= 900 || stageWidth >= 420)
      ? 112
      : layoutSize === 'phone-large'
        ? 104
        : 96
  const normalTileSize = Math.floor(clamp(tileWidth, 76, normalTileMax))
  // Keep compact rosters short enough to show all four rows above the rail.
  // The grid distributes these columns across the full Faux TV/nav width, so
  // this does not create the old inset while avoiding a vertical scrollbar.
  const compactTileSize = Math.floor(clamp(normalTileSize * 0.86, 64, normalTileSize))
  const rosterRows = Math.max(1, Math.ceil(Math.max(input.playerCount, 1) / rosterColumns))
  const shouldUseCompactBase =
    input.playerCount >= 16 && (layoutSize === 'phone-small' || rosterContentWidth < 320)

  const normalAvailableAfterTv =
    input.rosterHeight ??
    Math.max(0, normalStageHeight - normalDockClearance - GAME_VERTICAL_PADDING - GAME_SECTION_GAPS)
  const compactAvailableAfterTv =
    input.rosterHeight ??
    Math.max(
      0,
      compactStageHeight - compactDockClearance - GAME_VERTICAL_PADDING - GAME_SECTION_GAPS
    )
  const rosterChromeHeight = (rosterRows - 1) * rosterGap + ROSTER_HEADER_HEIGHT
  const normalTileHeight = input.sideBySide
    ? clamp(
        Math.floor((normalAvailableAfterTv - rosterChromeHeight) / rosterRows),
        72,
        normalTileSize
      )
    : normalTileSize
  const compactTileHeight = Math.min(compactTileSize, normalTileHeight)
  const normalRosterHeight = rosterRows * normalTileHeight + rosterChromeHeight
  const compactRosterHeight = rosterRows * compactTileHeight + rosterChromeHeight
  const minTvViewportHeight =
    layoutSize === 'phone-small' ? 112 : layoutSize === 'phone-medium' ? 132 : 144
  // The setting is an explicit force-on override. In the default state the
  // layout engine starts from the Log-only minimum and adds 0–3 rows only when
  // the measured surplus can contain them without crowding the roster.
  const tvLogRowHeight = viewportWidth <= 480 ? MOBILE_TV_LOG_ROW_HEIGHT : WIDE_TV_LOG_ROW_HEIGHT
  const minTvHeight =
    minTvViewportHeight + TV_CHROME_HEIGHT + (input.inlineLogVisible ? tvLogRowHeight : 0)
  // The TV only consumes roster height when the two panels share a column.
  const rosterTvReserve = input.sideBySide ? 0 : minTvHeight
  const normalWithoutHeader = normalRosterHeight - ROSTER_HEADER_HEIGHT
  const compactWithoutHeader = compactRosterHeight - ROSTER_HEADER_HEIGHT
  // Degrade in deliberate stages. User compact mode remains a force-on
  // preference, but a constrained viewport first compacts the chrome (labels
  // disappear and the dock scales) before we make the roster scroll.
  const normalStaticFits =
    !shouldUseCompactBase && normalWithoutHeader + rosterTvReserve <= normalAvailableAfterTv
  const bottomControlsMode: BottomControlsMode =
    input.userCompactRoster || !normalStaticFits ? 'compact' : 'normal'
  const availableAfterTv =
    bottomControlsMode === 'normal' ? normalAvailableAfterTv : compactAvailableAfterTv
  const selectedNavHeight = bottomControlsMode === 'normal' ? normalNavHeight : compactNavHeight
  const selectedNavContentHeight =
    bottomControlsMode === 'normal' ? normalNavContentHeight : compactNavContentHeight
  const selectedDockHeight = bottomControlsMode === 'normal' ? normalDockHeight : compactDockHeight
  const dockClearance = bottomControlsMode === 'normal' ? normalDockClearance : compactDockClearance
  const normalRosterFitsWithCompactChrome =
    !shouldUseCompactBase && normalWithoutHeader + rosterTvReserve <= compactAvailableAfterTv
  const baseRosterMode: Exclude<ResponsiveRosterMode, 'scroll'> =
    input.userCompactRoster || !normalRosterFitsWithCompactChrome ? 'compact-small' : 'normal'
  const selectedRosterWithoutHeader =
    baseRosterMode === 'compact-small' ? compactWithoutHeader : normalWithoutHeader
  const selectedRosterFits = selectedRosterWithoutHeader + rosterTvReserve <= availableAfterTv
  const rosterMode: ResponsiveRosterMode = selectedRosterFits ? baseRosterMode : 'scroll'
  const baseAvatarTileSize = baseRosterMode === 'compact-small' ? compactTileSize : normalTileSize
  const baseAvatarTileHeight =
    baseRosterMode === 'compact-small' ? compactTileHeight : normalTileHeight
  const baseRosterHeight =
    baseRosterMode === 'compact-small' ? compactRosterHeight : normalRosterHeight
  const baseRosterHeightWithoutHeader =
    baseRosterMode === 'compact-small' ? compactWithoutHeader : normalWithoutHeader
  const headerFits = baseRosterHeight + rosterTvReserve <= availableAfterTv
  const rosterHeaderMode: RosterHeaderMode =
    input.sideBySide || headerFits ? 'persistent' : 'tv-chip'
  const rosterDisplayHeight =
    rosterHeaderMode === 'persistent' ? baseRosterHeight : baseRosterHeightWithoutHeader
  const extraAfterMandatory = Math.max(0, availableAfterTv - rosterDisplayHeight - minTvHeight)
  const survivorStandoutMode = resolveSurvivorStandoutMode({
    layoutSize,
    rosterMode,
    extraAfterBaseRoster: extraAfterMandatory,
  })
  const survivorStandoutHeight = getSurvivorStandoutHeight(survivorStandoutMode)
  const featureReserve =
    input.playerCount <= SHORT_ROSTER_MAX_PLAYERS
      ? survivorStandoutHeight + SURVIVOR_STANDOUT_GAP_ALLOWANCE
      : 0
  const extraAfterFeature = Math.max(0, extraAfterMandatory - featureReserve)
  const tvLogRows = input.inlineLogVisible
    ? resolveAdaptiveTvLogRows(extraAfterFeature, tvLogRowHeight)
    : resolveAutomaticTvLogRows(extraAfterFeature, tvLogRowHeight)
  const baseLogRows = input.inlineLogVisible ? 1 : 0
  const logRowsFromExtra = Math.max(0, tvLogRows - baseLogRows)
  const remainingAfterLogRows = Math.max(0, extraAfterFeature - logRowsFromExtra * tvLogRowHeight)
  // Removing the bottom navigation must not make the Faux TV taller. That
  // reclaimed space belongs to the lower rail and roster, not the broadcast.
  const baseBreathingRoom = clamp(
    remainingAfterLogRows - (input.unifiedActionRail ? DEFAULT_NAV_HEIGHT : 0),
    0,
    resolveTvViewportExpansionLimit(layoutSize)
  )
  const compactRoster = baseRosterMode === 'compact-small'
  const avatarTileSize = baseAvatarTileSize
  const avatarTileSizePx = Math.max(0, Math.floor(avatarTileSize))
  // The unified rail replaces the old bottom navbar, which returns a sizeable
  // vertical band to the game screen. After the optional House Feed rows and
  // bounded TV expansion have taken what they can use, distribute every whole
  // remaining row-pixel across the roster. Without this final allocation the
  // flex container grows but its fixed-height grid remains pinned to the top,
  // producing a device-dependent empty row above the dock.
  const unusedRosterSpace = input.sideBySide
    ? availableAfterTv - rosterDisplayHeight - featureReserve
    : remainingAfterLogRows - baseBreathingRoom
  const residualRosterSpace = rosterMode === 'scroll' ? 0 : Math.max(0, unusedRosterSpace)
  const maxAvatarTileHeightExpansion = Math.max(
    0,
    Math.floor(avatarTileSizePx * (MAX_AVATAR_TILE_HEIGHT_RATIO - 1))
  )
  const avatarTileHeightExpansion = Math.min(
    maxAvatarTileHeightExpansion,
    Math.floor(residualRosterSpace / rosterRows)
  )
  const rosterFillConsumed = avatarTileHeightExpansion * rosterRows
  // Very tall screens should not distort portraits beyond the restrained
  // portrait ratio. Any residual after that cap returns to the TV viewport,
  // preserving a full composition without a blank spacer row.
  const overflowTvExpansion = input.sideBySide
    ? 0
    : Math.max(0, residualRosterSpace - rosterFillConsumed)
  const breathingRoom = baseBreathingRoom + overflowTvExpansion
  const tvHeight = minTvHeight + logRowsFromExtra * tvLogRowHeight + breathingRoom
  const tvViewportHeight = minTvViewportHeight + breathingRoom
  const rosterMaxHeight =
    rosterMode === 'scroll'
      ? Math.max(normalTileSize, availableAfterTv - rosterTvReserve)
      : baseRosterHeightWithoutHeader + avatarTileHeightExpansion * rosterRows
  const actionDockScale =
    input.unifiedActionRail || bottomControlsMode === 'normal' ? 1 : COMPACT_DOCK_SCALE
  const actionDockGap = bottomControlsMode === 'normal' ? NORMAL_DOCK_GAP : COMPACT_DOCK_GAP
  const avatarTileHeightPx = Math.max(0, baseAvatarTileHeight + avatarTileHeightExpansion)
  const rosterBoardHeightPx =
    rosterRows * avatarTileHeightPx + Math.max(0, rosterRows - 1) * rosterGap
  const navItemLabelDisplay = bottomControlsMode === 'normal' ? 'block' : 'none'

  const cssVars = {
    '--game-safe-top': `${roundPx(effectiveSafeTop)}px`,
    '--game-safe-bottom': `${roundPx(input.safeBottom)}px`,
    '--game-bottom-controls-mode': bottomControlsMode,
    '--game-action-dock-scale': String(actionDockScale),
    '--game-action-dock-height': `${roundPx(selectedDockHeight)}px`,
    '--game-action-dock-gap': `${roundPx(actionDockGap)}px`,
    '--game-layout-rhythm': `${roundPx(actionDockGap)}px`,
    '--game-nav-height': `${roundPx(selectedNavContentHeight)}px`,
    '--game-nav-item-label-display': navItemLabelDisplay,
    '--game-screen-floating-dock-clearance': `${roundPx(dockClearance)}px`,
    '--game-screen-tv-min-height': `${roundPx(tvHeight)}px`,
    '--game-screen-tv-viewport-min-height': `${roundPx(tvViewportHeight)}px`,
    '--game-tv-log-rows': String(tvLogRows),
    '--game-roster-max-height': `${roundPx(rosterMaxHeight)}px`,
    '--game-roster-board-height': `${roundPx(rosterBoardHeightPx)}px`,
    '--game-avatar-tile-size': `${avatarTileSizePx}px`,
    '--game-avatar-tile-height': `${avatarTileHeightPx}px`,
    '--game-roster-gap': `${rosterGap}px`,
    '--game-survivor-standout-min-height': `${survivorStandoutHeight}px`,
    '--game-shell-max-width': `${shellMaxWidth}px`,
    '--game-cabinet-max-width': `${shellMaxWidth}px`,
    '--game-cabinet-max-height': `${roundPx(cabinetMaxHeight)}px`,
  } as GameCssVars

  const debugLabel = buildDebugLabel(input, {
    layoutSize,
    baseRosterMode,
    rosterMode,
    rosterHeaderMode,
    bottomControlsMode,
    tvLogRows,
    survivorStandoutMode,
    effectiveSafeTop,
    dockClearance,
    navHeight: selectedNavHeight,
    rosterMaxHeight,
  })
  const signature = [
    layoutSize,
    Boolean(input.sideBySide),
    baseRosterMode,
    rosterMode,
    rosterHeaderMode,
    bottomControlsMode,
    tvLogRows,
    survivorStandoutMode,
    roundPx(tvHeight),
    roundPx(rosterMaxHeight),
    avatarTileSizePx,
    avatarTileHeightPx,
    rosterGap,
    roundPx(dockClearance),
    roundPx(selectedNavHeight),
    roundPx(effectiveSafeTop),
    shellMaxWidth,
    roundPx(cabinetMaxHeight),
  ].join(':')

  return {
    layoutSize,
    baseRosterMode,
    rosterMode,
    rosterHeaderMode,
    bottomControlsMode,
    compactRoster,
    sideBySide: Boolean(input.sideBySide),
    avatarTileSize: avatarTileSizePx,
    rosterGap,
    tvLogRows,
    survivorStandoutMode,
    cssVars,
    debugEnabled: input.debugEnabled === true,
    debugLabel,
    shellMaxWidth,
    revision: input.revision ?? 0,
    signature,
  }
}

function isLayoutDebugEnabled() {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  if (params.has('debugLayout')) return true
  try {
    return window.localStorage.getItem('bbmobile:debugLayout') === '1'
  } catch {
    return false
  }
}

function readViewportInput<TStage extends HTMLElement>(
  stageRef: RefObject<TStage | null>,
  options: {
    hasDock: boolean
    unifiedActionRail?: boolean
    playerCount: number
    userCompactRoster: boolean
    inlineLogVisible: boolean
  },
  revision: number
): ResponsiveGameLayoutInput {
  const visualViewport = window.visualViewport
  const viewportWidth = visualViewport?.width ?? window.innerWidth
  const viewportHeight = Math.max(visualViewport?.height ?? 0, window.innerHeight)
  const stage = stageRef.current
  const stageRect = stage?.getBoundingClientRect()
  const wideLayout = stage && getComputedStyle(stage).getPropertyValue('--game-wide-layout').trim()
  const roster = wideLayout ? stage?.querySelector<HTMLElement>('[data-houseguest-roster]') : null
  const rosterStyle = roster ? getComputedStyle(roster) : null
  const rosterWidth =
    roster && rosterStyle
      ? roster.clientWidth - readPx(rosterStyle.paddingLeft) - readPx(rosterStyle.paddingRight)
      : undefined
  const sideBySide =
    wideLayout === 'side-by-side' &&
    window.matchMedia('(min-width: 960px) and (min-height: 640px)').matches
  const rosterHeight =
    sideBySide && roster && rosterStyle
      ? roster.clientHeight - readPx(rosterStyle.paddingTop) - readPx(rosterStyle.paddingBottom)
      : undefined
  const navRect = document.querySelector<HTMLElement>('.nav-bar')?.getBoundingClientRect()
  const rootStyle = getComputedStyle(document.documentElement)
  const safeTop = Math.max(
    readPx(rootStyle.getPropertyValue('--safe-top')),
    readPx(rootStyle.getPropertyValue('--app-safe-area-top'))
  )
  const safeBottom = Math.max(
    readPx(rootStyle.getPropertyValue('--safe-bottom')),
    readPx(rootStyle.getPropertyValue('--safe-area-inset-bottom'))
  )
  const isAndroidLike = document.documentElement.classList.contains('is-chrome-android')

  return {
    viewportWidth,
    viewportHeight,
    stageWidth: stageRect?.width ?? Math.min(viewportWidth, DEFAULT_PHONE_WIDTH),
    stageHeight: stageRect?.height ?? viewportHeight,
    rosterWidth,
    rosterHeight,
    sideBySide,
    safeTop,
    safeBottom,
    navHeight: options.unifiedActionRail ? 0 : (navRect?.height ?? DEFAULT_NAV_HEIGHT + safeBottom),
    dockHeight: options.hasDock
      ? estimateDockHeight(stageRect?.width ?? Math.min(viewportWidth, DEFAULT_PHONE_WIDTH))
      : 0,
    hasDock: options.hasDock,
    unifiedActionRail: options.unifiedActionRail,
    playerCount: options.playerCount,
    userCompactRoster: options.userCompactRoster,
    inlineLogVisible: options.inlineLogVisible,
    isAndroidLike,
    debugEnabled: isLayoutDebugEnabled(),
    revision,
  }
}

export function useResponsiveGameLayout<TStage extends HTMLElement>(
  stageRef: RefObject<TStage | null>,
  options: {
    hasDock: boolean
    unifiedActionRail?: boolean
    playerCount: number
    userCompactRoster: boolean
    inlineLogVisible: boolean
    freezeLayout?: boolean
    presentationKey?: string
  }
) {
  const revisionRef = useRef(0)
  const measuredInputRef = useRef<ResponsiveGameLayoutInput | null>(null)
  const {
    hasDock,
    unifiedActionRail = false,
    playerCount,
    userCompactRoster,
    inlineLogVisible,
    freezeLayout = false,
    presentationKey,
  } = options
  const [budget, setBudget] = useState<ResponsiveGameLayoutBudget>(() =>
    computeResponsiveGameLayout({
      viewportWidth: DEFAULT_PHONE_WIDTH,
      viewportHeight: DEFAULT_PHONE_HEIGHT,
      stageWidth: DEFAULT_PHONE_WIDTH,
      stageHeight: DEFAULT_PHONE_HEIGHT,
      safeTop: 0,
      safeBottom: 0,
      navHeight: unifiedActionRail ? 0 : DEFAULT_NAV_HEIGHT,
      dockHeight: 0,
      hasDock,
      unifiedActionRail,
      playerCount,
      userCompactRoster,
      revision: 0,
      inlineLogVisible,
    })
  )

  const measure = useCallback(() => {
    const input = readViewportInput(
      stageRef,
      {
        hasDock,
        unifiedActionRail,
        playerCount,
        userCompactRoster,
        inlineLogVisible,
      },
      revisionRef.current + 1
    )
    const previous = measuredInputRef.current
    // Preserve tile geometry during ceremonies, but never freeze an obsolete
    // phone viewport or safe area. Native insets can arrive after the first
    // measurement, including while the opening presentation is active.
    if (
      freezeLayout &&
      previous &&
      previous.viewportWidth === input.viewportWidth &&
      previous.viewportHeight === input.viewportHeight &&
      previous.rosterWidth === input.rosterWidth &&
      previous.rosterHeight === input.rosterHeight &&
      previous.sideBySide === input.sideBySide &&
      previous.safeTop === input.safeTop &&
      previous.safeBottom === input.safeBottom
    ) {
      return
    }
    revisionRef.current += 1
    measuredInputRef.current = input
    const next = computeResponsiveGameLayout(input)
    setBudget((prev) =>
      prev.signature === next.signature && prev.debugLabel === next.debugLabel ? prev : next
    )
  }, [
    freezeLayout,
    hasDock,
    inlineLogVisible,
    playerCount,
    stageRef,
    unifiedActionRail,
    userCompactRoster,
  ])

  useEffect(() => {
    let frameId = 0
    let settledTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleMeasurement = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(measure)
    }
    const scheduleSettledMeasurement = () => {
      scheduleMeasurement()
      clearTimeout(settledTimer)
      settledTimer = setTimeout(scheduleMeasurement, 350)
    }
    measure()
    scheduleSettledMeasurement()
    window.addEventListener('resize', scheduleMeasurement)
    window.addEventListener('orientationchange', scheduleSettledMeasurement)
    window.addEventListener('pageshow', scheduleMeasurement)
    document.addEventListener('fullscreenchange', scheduleMeasurement)
    screen.orientation?.addEventListener?.('change', scheduleSettledMeasurement)
    window.visualViewport?.addEventListener('resize', scheduleMeasurement)
    const observed = [stageRef.current, document.querySelector<HTMLElement>('.nav-bar')].filter(
      (el): el is HTMLElement => el instanceof HTMLElement
    )
    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleMeasurement)
      observed.forEach((el) => resizeObserver?.observe(el))
    }

    return () => {
      window.cancelAnimationFrame(frameId)
      clearTimeout(settledTimer)
      window.removeEventListener('resize', scheduleMeasurement)
      window.removeEventListener('orientationchange', scheduleSettledMeasurement)
      window.removeEventListener('pageshow', scheduleMeasurement)
      document.removeEventListener('fullscreenchange', scheduleMeasurement)
      screen.orientation?.removeEventListener?.('change', scheduleSettledMeasurement)
      window.visualViewport?.removeEventListener('resize', scheduleMeasurement)
      resizeObserver?.disconnect()
    }
  }, [measure, stageRef, presentationKey])

  useEffect(() => {
    const root = document.documentElement
    const cssVars = budget.cssVars
    const previousShellMaxWidth = root.style.getPropertyValue('--app-shell-max-width')
    const previousNavHeight = root.style.getPropertyValue('--nav-bar-height')
    const previousBottomControlsMode = root.style.getPropertyValue('--game-bottom-controls-mode')
    const previousDockScale = root.style.getPropertyValue('--game-action-dock-scale')
    const previousDockHeight = root.style.getPropertyValue('--game-action-dock-height')
    const previousDockGap = root.style.getPropertyValue('--game-action-dock-gap')
    const previousGameNavHeight = root.style.getPropertyValue('--game-nav-height')
    const previousNavItemLabelDisplay = root.style.getPropertyValue('--game-nav-item-label-display')
    root.style.setProperty('--app-shell-max-width', `${budget.shellMaxWidth}px`)
    root.style.setProperty('--nav-bar-height', cssVars['--game-nav-height'])
    root.style.setProperty('--game-bottom-controls-mode', cssVars['--game-bottom-controls-mode'])
    root.style.setProperty('--game-action-dock-scale', cssVars['--game-action-dock-scale'])
    root.style.setProperty('--game-action-dock-height', cssVars['--game-action-dock-height'])
    root.style.setProperty('--game-action-dock-gap', cssVars['--game-action-dock-gap'])
    root.style.setProperty('--game-nav-height', cssVars['--game-nav-height'])
    root.style.setProperty(
      '--game-nav-item-label-display',
      cssVars['--game-nav-item-label-display']
    )
    return () => {
      if (previousShellMaxWidth) {
        root.style.setProperty('--app-shell-max-width', previousShellMaxWidth)
      } else {
        root.style.removeProperty('--app-shell-max-width')
      }
      if (previousNavHeight) {
        root.style.setProperty('--nav-bar-height', previousNavHeight)
      } else {
        root.style.removeProperty('--nav-bar-height')
      }
      if (previousBottomControlsMode) {
        root.style.setProperty('--game-bottom-controls-mode', previousBottomControlsMode)
      } else {
        root.style.removeProperty('--game-bottom-controls-mode')
      }
      if (previousDockScale) {
        root.style.setProperty('--game-action-dock-scale', previousDockScale)
      } else {
        root.style.removeProperty('--game-action-dock-scale')
      }
      if (previousDockHeight) {
        root.style.setProperty('--game-action-dock-height', previousDockHeight)
      } else {
        root.style.removeProperty('--game-action-dock-height')
      }
      if (previousDockGap) {
        root.style.setProperty('--game-action-dock-gap', previousDockGap)
      } else {
        root.style.removeProperty('--game-action-dock-gap')
      }
      if (previousGameNavHeight) {
        root.style.setProperty('--game-nav-height', previousGameNavHeight)
      } else {
        root.style.removeProperty('--game-nav-height')
      }
      if (previousNavItemLabelDisplay) {
        root.style.setProperty('--game-nav-item-label-display', previousNavItemLabelDisplay)
      } else {
        root.style.removeProperty('--game-nav-item-label-display')
      }
    }
  }, [budget.cssVars, budget.shellMaxWidth])

  return budget
}
