import { useEffect, useMemo, useState, type ChangeEvent } from 'react'

import MinigameHost, { type MinigameParticipant } from '../../components/MinigameHost/MinigameHost'
import { getAll as getAllHouseguests } from '../../data/houseguests'
import { getAllGames, type GameRegistryEntry } from '../../minigames/registry'
import { loadOnlineMinigameCatalog, makeOnlineGameEntry } from '../../minigames/onlineRotation'
import { isSocialChallengeGameKey } from '../../minigames/socialChallenges/shared'
import { setPhase } from '../../store/gameSlice'
import { store } from '../../store/store'
import { getRouteFlag, getRouteSearchParams } from '../../utils/routeQuery'
import './MinigameLab.css'

const DEFAULT_SEED = 424242
const DEFAULT_PLAYERS = 4
const MIN_PLAYERS = 2
const MAX_PLAYERS = 16
const MIN_SEED = 0
const MAX_SEED = Number.MAX_SAFE_INTEGER
export const KEYBOARD_GAME_KEYS = [
  'capitalization',
  'dontGoOver',
  'estimationGame',
  'famousFigures',
  'hangman',
  'threeDigitsQuiz',
] as const

interface MinigameLabProps {
  keyboardGamesOnly?: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function parseInteger(value: string | null, fallback: number, min: number, max: number): number {
  if (value == null || value.trim() === '') return fallback
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return fallback
  return clamp(parsed, min, max)
}

function readInitialFlag(name: string, fallback: boolean): boolean {
  const params = getRouteSearchParams()
  return params.has(name) ? getRouteFlag(name) : fallback
}

function buildParticipants(count: number, usePortraitRoster = false): MinigameParticipant[] {
  if (usePortraitRoster) {
    const roster = getAllHouseguests()
    return Array.from({ length: clamp(count, MIN_PLAYERS, MAX_PLAYERS) }, (_unused, index) => {
      const houseguest = roster[index % roster.length]
      return {
        id: houseguest?.id ?? `portrait-player-${index + 1}`,
        name: houseguest?.name ?? `AI ${index}`,
        isHuman: index === 0,
        avatar: houseguest?.avatar,
        precomputedScore: Math.max(0, 100 - index * 9),
        previousPR: index === 0 ? null : Math.max(0, 90 - index * 7),
      }
    })
  }
  return Array.from({ length: clamp(count, MIN_PLAYERS, MAX_PLAYERS) }, (_unused, index) => ({
    id: `player-${index + 1}`,
    name: index === 0 ? 'You' : `AI ${index}`,
    isHuman: index === 0,
    avatar: undefined,
    precomputedScore: Math.max(0, 100 - index * 9),
    previousPR: index === 0 ? null : Math.max(0, 90 - index * 7),
  }))
}

function formatGameLabel(game: GameRegistryEntry | null): string {
  if (!game) return 'Unknown game'
  return `${game.title}${game.vipOnly ? ' · VIP' : ''} · ${game.category} · ${game.metricLabel}`
}

export default function MinigameLab({ keyboardGamesOnly = false }: MinigameLabProps) {
  const params = useMemo(() => getRouteSearchParams(), [])
  const testCompetitionContext = params.get('testCompetitionContext')
  const [onlineGames, setOnlineGames] = useState<GameRegistryEntry[]>([])
  const [onlineLoaded, setOnlineLoaded] = useState(false)
  const [loadOnline, setLoadOnline] = useState(
    () => params.get('game')?.startsWith('online:') || getRouteFlag('online')
  )
  useEffect(() => {
    if (!import.meta.env.DEV || keyboardGamesOnly || !loadOnline) return
    let active = true
    void loadOnlineMinigameCatalog().then((catalog) => {
      if (!active) return
      setOnlineGames((catalog?.games ?? []).map((game) => makeOnlineGameEntry(game, 'quickTap')))
      setOnlineLoaded(true)
    })
    return () => {
      active = false
    }
  }, [keyboardGamesOnly, loadOnline])
  const activeGames = useMemo(
    () =>
      [...getAllGames(), ...onlineGames]
        .filter((game) => !game.retired || game.vipOnly)
        .filter(
          (game) =>
            !keyboardGamesOnly ||
            KEYBOARD_GAME_KEYS.includes(game.key as (typeof KEYBOARD_GAME_KEYS)[number])
        )
        .slice()
        .sort((left, right) => {
          const titleDiff = left.title.localeCompare(right.title)
          return titleDiff !== 0 ? titleDiff : left.key.localeCompare(right.key)
        }),
    [keyboardGamesOnly, onlineGames]
  )

  const initialGameKey = params.get('game') ?? activeGames[0]?.key ?? ''
  const [selectedGameKey, setSelectedGameKey] = useState(initialGameKey)
  const [seed, setSeed] = useState(() =>
    parseInteger(params.get('seed'), DEFAULT_SEED, MIN_SEED, MAX_SEED)
  )
  const [playerCount, setPlayerCount] = useState(() =>
    parseInteger(params.get('players'), DEFAULT_PLAYERS, MIN_PLAYERS, MAX_PLAYERS)
  )
  const [skipRules, setSkipRules] = useState(() => readInitialFlag('skipRules', true))
  const [skipCountdown, setSkipCountdown] = useState(() => readInitialFlag('skipCountdown', true))
  const [premiumPreview, setPremiumPreview] = useState(() => readInitialFlag('vipPreview', false))
  const [quickTapVipPreview, setQuickTapVipPreview] = useState(() =>
    readInitialFlag('quickTapVip', false)
  )
  const [previewStage, setPreviewStage] = useState(() => {
    const stage = params.get('stage')
    return stage === 'final' || stage === 'round6' || stage === 'final2' ? stage : ''
  })
  const [previewNonce, setPreviewNonce] = useState(0)
  const [lastResult, setLastResult] = useState<string | null>(null)
  const [completionCount, setCompletionCount] = useState(0)
  const [isMinimized, setIsMinimized] = useState(
    () => params.has('game') && !readInitialFlag('showLab', false)
  )

  const freezeEnabled = getRouteFlag('freeze')
  const capitalizationContext =
    params.get('context') === 'battleBack' ? ('battleBack' as const) : undefined
  const requestedOnline = selectedGameKey.startsWith('online:')
  const selectedGame =
    activeGames.find((game) => game.key === selectedGameKey) ??
    (requestedOnline ? null : (activeGames[0] ?? null))
  const socialChallenge = selectedGame && isSocialChallengeGameKey(selectedGame.key)
  const hasRosterBounds = socialChallenge || selectedGame?.online != null
  const minimumPlayers = (hasRosterBounds ? selectedGame?.minPlayers : undefined) ?? MIN_PLAYERS
  const maximumPlayers = (hasRosterBounds ? selectedGame?.maxPlayers : undefined) ?? MAX_PLAYERS
  const previewPlayerCount = clamp(playerCount, minimumPlayers, maximumPlayers)
  const usesPortraitRoster =
    !!socialChallenge ||
    selectedGame?.key === 'cardClash' ||
    selectedGame?.key === 'houseOfDarkness'
  const participants = useMemo(
    () => buildParticipants(previewPlayerCount, usesPortraitRoster),
    [previewPlayerCount, usesPortraitRoster]
  )
  const validPreviewStage =
    selectedGame?.key === 'cardClash'
      ? previewStage === 'final'
        ? previewStage
        : ''
      : selectedGame?.key === 'houseOfDarkness'
        ? previewStage === 'round6' || previewStage === 'final2'
          ? previewStage
          : ''
        : ''
  const previewKey = `${selectedGame?.key ?? 'unknown'}:${seed}:${previewPlayerCount}:${skipRules ? 1 : 0}:${skipCountdown ? 1 : 0}:${premiumPreview ? 1 : 0}:${quickTapVipPreview ? 1 : 0}:${validPreviewStage}:${previewNonce}`

  useEffect(() => {
    if (import.meta.env.DEV && testCompetitionContext === 'loh') {
      store.dispatch(setPhase('loh_comp'))
    }
  }, [testCompetitionContext])

  const clearLastResult = () => {
    setLastResult(null)
    setCompletionCount(0)
  }

  const handleGameChange = (event: ChangeEvent<HTMLSelectElement>) => {
    setSelectedGameKey(event.currentTarget.value)
    setPreviewStage('')
    setPreviewNonce(0)
    clearLastResult()
  }

  const handleSeedChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextSeed = event.currentTarget.valueAsNumber
    setSeed(Number.isFinite(nextSeed) ? clamp(nextSeed, MIN_SEED, MAX_SEED) : DEFAULT_SEED)
    clearLastResult()
  }

  const handlePlayerChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextPlayers = event.currentTarget.valueAsNumber
    setPlayerCount(
      clamp(
        Number.isFinite(nextPlayers) ? nextPlayers : DEFAULT_PLAYERS,
        minimumPlayers,
        maximumPlayers
      )
    )
    clearLastResult()
  }

  const handleSkipRulesChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSkipRules(event.currentTarget.checked)
    clearLastResult()
  }

  const handleSkipCountdownChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSkipCountdown(event.currentTarget.checked)
    clearLastResult()
  }

  const handlePremiumPreviewChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPremiumPreview(event.currentTarget.checked)
    clearLastResult()
  }

  const handleQuickTapVipPreviewChange = (event: ChangeEvent<HTMLInputElement>) => {
    setQuickTapVipPreview(event.currentTarget.checked)
    clearLastResult()
  }

  const handleRestartPreview = () => {
    setPreviewNonce((current) => current + 1)
    clearLastResult()
  }

  const handleCloseLab = () => {
    if (window.history.length > 1) {
      window.history.back()
    } else {
      window.location.hash = '#/'
    }
  }

  if (isMinimized) {
    return (
      <main className="minigame-lab minigame-lab--minimized" data-testid="minigame-lab">
        {requestedOnline && !selectedGame && (
          <p role="status">
            {onlineLoaded
              ? 'The requested online game is unavailable.'
              : 'Loading published online game…'}
          </p>
        )}
        {selectedGame && (
          <MinigameHost
            key={previewKey}
            game={selectedGame}
            gameOptions={{
              seed,
              labPreview: true,
              minigameLabPreview: true,
              quickTapVariantPreview:
                import.meta.env.DEV &&
                (selectedGame.key === 'quickTap' || selectedGame.key === 'quickTapSeasons')
                  ? quickTapVipPreview
                  : undefined,
              capitalizationContext,
              previewStage: validPreviewStage || undefined,
            }}
            participants={participants}
            skipRules={skipRules}
            skipCountdown={skipCountdown}
            premiumPresentationOverride={premiumPreview}
            onDone={(rawValue, partial, completion) => {
              setCompletionCount((current) => current + 1)
              const rounded = Math.round(rawValue)
              setLastResult(
                completion?.authoritativeWinnerId
                  ? `${selectedGame.title}: authoritative winner ${completion.authoritativeWinnerId} (${rounded})${partial ? ' [partial]' : ''}`
                  : `${selectedGame.title}: completed with ${rounded}${partial ? ' [partial]' : ''}`
              )
            }}
          />
        )}
        <button
          type="button"
          className="minigame-lab__restore"
          onClick={() => setIsMinimized(false)}
          aria-label="Restore minigame lab"
        >
          Open Lab
        </button>
      </main>
    )
  }

  return (
    <main className="minigame-lab" data-testid="minigame-lab">
      <section className="minigame-lab__panel" aria-label="Minigame lab controls">
        <div className="minigame-lab__header">
          <div className="minigame-lab__header-row">
            <p className="minigame-lab__eyebrow">
              {keyboardGamesOnly ? 'Native keyboard QA' : 'Minigame lab'}
            </p>
            <div className="minigame-lab__window-actions">
              <button
                type="button"
                onClick={() => setIsMinimized(true)}
                aria-label="Minimize minigame lab"
              >
                Minimize
              </button>
              <button type="button" onClick={handleCloseLab} aria-label="Close minigame lab">
                Close
              </button>
            </div>
          </div>
          <h1 className="minigame-lab__title">
            {keyboardGamesOnly ? 'Keyboard game test page' : 'Registry-backed QA arena'}
          </h1>
          <p className="minigame-lab__lede">
            {keyboardGamesOnly
              ? 'Test every game that needs typed input. Each game uses the device keyboard only.'
              : 'Pick any active mini-game, freeze the frame when needed, and verify the host contract without digging through the full app.'}
          </p>
        </div>

        <div className="minigame-lab__badges" aria-label="Current lab state">
          <span className="minigame-lab__badge" data-testid="minigame-lab-freeze-indicator">
            {freezeEnabled ? 'Freeze on' : 'Freeze off'}
          </span>
          <span className="minigame-lab__badge">
            {activeGames.length} {keyboardGamesOnly ? 'keyboard games' : 'active games'}
          </span>
          <span className="minigame-lab__badge">{previewPlayerCount} players</span>
          <span className="minigame-lab__badge">
            {premiumPreview ? 'VIP presentation' : 'Standard presentation'}
          </span>
          {selectedGame?.key === 'capitalization' && capitalizationContext === 'battleBack' && (
            <span className="minigame-lab__badge">Back 2 the Game context</span>
          )}
        </div>

        <div className="minigame-lab__controls">
          {!keyboardGamesOnly && !onlineLoaded && (
            <button
              type="button"
              className="minigame-lab__restart"
              disabled={loadOnline}
              onClick={() => setLoadOnline(true)}
            >
              {loadOnline ? 'Loading GitHub games…' : 'Load GitHub games'}
            </button>
          )}
          <label className="minigame-lab__field">
            <span>Game</span>
            <select
              value={selectedGame?.key ?? ''}
              onChange={handleGameChange}
              aria-label="Selected game"
            >
              {requestedOnline && !selectedGame && (
                <option value="">
                  {onlineLoaded ? 'Online game unavailable' : 'Loading online game…'}
                </option>
              )}
              {activeGames.map((game) => (
                <option key={game.key} value={game.key}>
                  {game.title}
                  {game.vipOnly ? ' · VIP' : ''}
                </option>
              ))}
            </select>
          </label>

          {usesPortraitRoster && (
            <label className="minigame-lab__field">
              <span>Preview stage</span>
              <select
                value={validPreviewStage}
                onChange={(event) => {
                  setPreviewStage(event.currentTarget.value)
                  clearLastResult()
                }}
                aria-label="Portrait preview stage"
              >
                <option value="">Normal start</option>
                {selectedGame?.key === 'cardClash' && (
                  <option value="final">Deck of Light finale</option>
                )}
                {selectedGame?.key === 'houseOfDarkness' && (
                  <option value="round6">Darkness round six</option>
                )}
                {selectedGame?.key === 'houseOfDarkness' && (
                  <option value="final2">Endless final two</option>
                )}
              </select>
            </label>
          )}

          <label className="minigame-lab__field">
            <span>Seed</span>
            <input
              type="number"
              min={MIN_SEED}
              max={MAX_SEED}
              value={seed}
              onChange={handleSeedChange}
              aria-label="Seed"
            />
          </label>

          <label className="minigame-lab__field">
            <span>Players</span>
            <input
              type="number"
              min={minimumPlayers}
              max={maximumPlayers}
              value={previewPlayerCount}
              onChange={handlePlayerChange}
              aria-label="Players"
            />
          </label>

          <label className="minigame-lab__toggle">
            <input type="checkbox" checked={skipRules} onChange={handleSkipRulesChange} />
            <span>Skip rules</span>
          </label>

          <label className="minigame-lab__toggle">
            <input type="checkbox" checked={skipCountdown} onChange={handleSkipCountdownChange} />
            <span>Skip countdown</span>
          </label>

          <label className="minigame-lab__toggle">
            <input type="checkbox" checked={premiumPreview} onChange={handlePremiumPreviewChange} />
            <span>VIP presentation</span>
          </label>

          {(selectedGame?.key === 'quickTap' || selectedGame?.key === 'quickTapSeasons') &&
            import.meta.env.DEV && (
              <label className="minigame-lab__toggle">
                <input
                  type="checkbox"
                  checked={quickTapVipPreview}
                  onChange={handleQuickTapVipPreviewChange}
                />
                <span>Quick Tap / Seasons VIP rules</span>
              </label>
            )}

          <button type="button" className="minigame-lab__restart" onClick={handleRestartPreview}>
            Restart preview
          </button>
        </div>

        <div className="minigame-lab__summary">
          <h2 className="minigame-lab__summary-title" data-testid="minigame-lab-selected-title">
            {selectedGame?.title ?? 'Unknown game'}
          </h2>
          <p className="minigame-lab__summary-copy">
            {selectedGame?.description ??
              'Select a game from the registry to inspect its host flow.'}
          </p>
          <p className="minigame-lab__summary-meta">{formatGameLabel(selectedGame)}</p>
          <span data-testid="minigame-lab-completion-count">{completionCount}</span>
          <ul className="minigame-lab__instructions">
            {(selectedGame?.instructions ?? []).map((instruction) => (
              <li key={instruction}>{instruction}</li>
            ))}
          </ul>
          {lastResult && (
            <p className="minigame-lab__result" data-testid="minigame-lab-last-result">
              {lastResult}
            </p>
          )}
        </div>
      </section>

      {selectedGame && (
        <MinigameHost
          key={previewKey}
          game={selectedGame}
          gameOptions={{
            seed,
            labPreview: true,
            minigameLabPreview: true,
            quickTapVariantPreview:
              import.meta.env.DEV &&
              (selectedGame.key === 'quickTap' || selectedGame.key === 'quickTapSeasons')
                ? quickTapVipPreview
                : undefined,
            capitalizationContext,
            previewStage: validPreviewStage || undefined,
          }}
          participants={participants}
          skipRules={skipRules}
          skipCountdown={skipCountdown}
          premiumPresentationOverride={premiumPreview}
          onDone={(rawValue, partial, completion) => {
            setCompletionCount((current) => current + 1)
            const rounded = Math.round(rawValue)
            if (completion?.authoritativeWinnerId) {
              setLastResult(
                `${selectedGame.title}: authoritative winner ${completion.authoritativeWinnerId} (${rounded})${partial ? ' [partial]' : ''}`
              )
              return
            }
            setLastResult(
              `${selectedGame.title}: completed with ${rounded}${partial ? ' [partial]' : ''}`
            )
          }}
        />
      )}
    </main>
  )
}
