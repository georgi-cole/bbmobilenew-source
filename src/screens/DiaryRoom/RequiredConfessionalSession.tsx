import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useBlocker } from 'react-router'
import { isPracticeDayRuntime } from '../../onboarding/practiceDayRuntime'
import type { ActiveConfessionalDecision } from '../../store/confessionalDecisionSelectors'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { setConfessionalMusicMode } from '../../store/uiSlice'
import { preloadImages } from '../../utils/preloadImages'
import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'
import PracticeDayExit from '../PracticeDay/PracticeDayExit'
import RequiredConfessionalDecision from './RequiredConfessionalDecision'
import {
  getRequiredConfessionalPresentation,
  type RequiredConfessionalPresentation,
} from './requiredConfessionalPresentation'
import {
  CONFESSIONAL_DOOR_SRC,
  CONFESSIONAL_PAINTING_SRC,
  CONFESSIONAL_PAINTING_STYLE,
} from './diaryRoomAssets'
import './DiaryRoom.css'
import './RequiredConfessionalSession.css'
import './RequiredConfessionalSessionFixes.css'
import './RequiredConfessionalCompletion.css'

interface Props {
  decision: ActiveConfessionalDecision | null
  onReturnToGame: (
    returnCue: string,
    decisionType: ActiveConfessionalDecision['type'] | null
  ) => void
  onCinematicDecisionCommitted?: (decisionType: ActiveConfessionalDecision['type']) => boolean
}

interface CompletedDecisionState {
  decision: ActiveConfessionalDecision
  presentation: RequiredConfessionalPresentation
}

const CLASSIC_ENTRY_MS = 1320
const SURVIVAL_ENTRY_MS = 900
const VOTE_DECISION_TYPES = new Set<ActiveConfessionalDecision['type']>([
  'eviction_vote',
  'double_vote',
  'tie_break',
])

export default function RequiredConfessionalSession({
  decision,
  onReturnToGame,
  onCinematicDecisionCommitted,
}: Props) {
  const dispatch = useAppDispatch()
  const game = useAppSelector((state) => state.game)
  const survival = game.mode === 'survival'
  const cupidPairsActive = game.cupidArrow?.status === 'active'
  const [entryActive, setEntryActive] = useState(true)
  const [lastReturnCue, setLastReturnCue] = useState('game')
  const [sourceDecisionType] = useState<ActiveConfessionalDecision['type'] | null>(
    decision?.type ?? null
  )
  const [lastDecisionType, setLastDecisionType] = useState<
    ActiveConfessionalDecision['type'] | null
  >(decision?.type ?? null)
  const [completedDecision, setCompletedDecision] = useState<CompletedDecisionState | null>(null)
  const [completedSummary, setCompletedSummary] = useState<string | null>(null)
  const cinematicNavigationAllowed = useRef(false)
  const navigationBlocker = useBlocker(
    ({ nextLocation }) =>
      decision !== null &&
      !(cinematicNavigationAllowed.current && nextLocation.pathname === '/game')
  )
  const presentation = useMemo(
    () => (decision ? getRequiredConfessionalPresentation(decision, game) : null),
    [decision, game]
  )
  const displayDecision = decision ?? completedDecision?.decision ?? null
  const displayPresentation = presentation ?? completedDecision?.presentation ?? null
  const decisionComplete = decision === null && completedDecision !== null
  const confirmedPlayers = useMemo(() => {
    if (!completedSummary) return []
    return game.players.filter((player) =>
      new RegExp(`\\b${player.name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\b`, 'i').test(
        completedSummary
      )
    )
  }, [completedSummary, game.players])

  const entryDuration = survival ? SURVIVAL_ENTRY_MS : CLASSIC_ENTRY_MS

  useEffect(() => {
    preloadImages([CONFESSIONAL_PAINTING_SRC, CONFESSIONAL_DOOR_SRC])
    dispatch(setConfessionalMusicMode('normal'))
    return () => {
      dispatch(setConfessionalMusicMode('normal'))
    }
  }, [dispatch])

  useEffect(() => {
    const timeout = window.setTimeout(() => setEntryActive(false), entryDuration)
    return () => window.clearTimeout(timeout)
  }, [entryDuration])

  useEffect(() => {
    if (navigationBlocker.state === 'blocked') navigationBlocker.reset()
  }, [navigationBlocker])

  useEffect(() => {
    if (decision) dispatch(setConfessionalMusicMode('normal'))
  }, [decision, dispatch])

  const handleReturnToGame = () => {
    dispatch(setConfessionalMusicMode('normal'))
    onReturnToGame(lastReturnCue, sourceDecisionType)
  }

  return (
    <main
      className="diary-room required-confessional"
      data-testid="required-confessional-session"
      data-decision-type={displayDecision?.type ?? lastDecisionType ?? undefined}
      data-cupid-pairs={cupidPairsActive ? 'true' : 'false'}
      style={CONFESSIONAL_PAINTING_STYLE}
    >
      {entryActive && (
        <div
          className="diary-room__entry-overlay required-confessional__entry-overlay"
          aria-hidden="true"
          style={
            {
              '--diary-room-entry-overlay-ms': `${entryDuration}ms`,
            } as CSSProperties
          }
        >
          <div className="diary-room__entry-stage">
            <div className="diary-room__entry-light" />
            <div className="diary-room__entry-threshold" />
            <div className="diary-room__entry-doorway">
              <div className="diary-room__entry-header-ornament" />
              <div className="diary-room__entry-seam" />
              <div className="diary-room__entry-door diary-room__entry-door--left">
                <img
                  className="diary-room__entry-door-image diary-room__entry-door-image--left"
                  src={CONFESSIONAL_DOOR_SRC}
                  alt=""
                />
              </div>
              <div className="diary-room__entry-door diary-room__entry-door--right">
                <img
                  className="diary-room__entry-door-image diary-room__entry-door-image--right"
                  src={CONFESSIONAL_DOOR_SRC}
                  alt=""
                />
              </div>
            </div>
          </div>
          <div className="diary-room__entry-copy">
            <span className="diary-room__entry-eyebrow">Confessional</span>
            <strong>The Big Eye is ready for you.</strong>
          </div>
        </div>
      )}

      <div
        className={`diary-room__shell${entryActive ? ' diary-room__shell--masked' : ''}`}
        data-testid="required-confessional-shell"
      >
        <header className="diary-room__header required-confessional__header">
          {decisionComplete || decision === null ? (
            <GameBackButton
              className="diary-room__back"
              label="Return to the Hub"
              onClick={handleReturnToGame}
            />
          ) : (
            <span
              className="diary-room__back diary-room__back--locked"
              aria-label="Decision required — complete your choice before leaving"
              title="You must complete your decision before leaving the Confessional."
            >
              🔒 Locked
            </span>
          )}
          <h1 className="diary-room__title">🚪 Confessional</h1>
          <PracticeDayExit />
        </header>

        <div className="diary-room__body required-confessional__body">
          <div className="diary-room__confess required-confessional__confess">
            <p className="required-confessional__privacy-note">
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="5" y="10" width="14" height="11" rx="3" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" />
              </svg>
              Your decision stays private.
            </p>

            <div className="diary-room__chat required-confessional__chat" aria-live="polite">
              {displayDecision && displayPresentation ? (
                <div
                  className={`diary-room__bubble diary-room__bubble--bb diary-room__bubble--decision required-confessional__decision-bubble${decisionComplete ? ' required-confessional__decision-bubble--complete' : ''}`}
                >
                  <span className="diary-room__bubble-author">📺 The Big Eye</span>
                  <strong className="required-confessional__decision-title">
                    {displayPresentation.title}
                  </strong>
                  <span className="diary-room__bubble-text">{displayPresentation.prompt}</span>
                  {isPracticeDayRuntime && !decisionComplete && (
                    <div data-practice-decision-coach />
                  )}

                  {decisionComplete ? (
                    <section
                      className={`required-confessional__decision-reveal${completedDecision?.decision.type === 'eviction_vote' ? ' required-confessional__decision-reveal--elimination' : ''}`}
                      aria-label="Confirmed decision"
                    >
                      <span className="required-confessional__decision-reveal-label">
                        {completedDecision?.decision.type === 'eviction_vote'
                          ? 'Ballot sealed'
                          : '✓ Locked in'}
                      </span>
                      <p className="required-confessional__decision-complete required-confessional__decision-complete--summary">
                        {completedSummary ?? 'Your choice has been recorded.'}
                      </p>
                      {confirmedPlayers.length > 0 && (
                        <div
                          className="required-confessional__confirmed-players"
                          aria-label="Confirmed selection"
                        >
                          {confirmedPlayers.map((player) => {
                            return (
                              <div
                                key={player.id}
                                className="required-confessional__confirmed-player"
                              >
                                <PlayerAvatar
                                  player={player}
                                  size="sm"
                                  showRelationshipOutline={false}
                                />
                                <span>{player.name}</span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                      <p className="required-confessional__decision-complete required-confessional__decision-complete--return">
                        Return to the Hub to continue the ceremony.
                      </p>
                    </section>
                  ) : (
                    <RequiredConfessionalDecision
                      key={displayPresentation.key}
                      decision={displayDecision}
                      presentation={displayPresentation}
                      onDecisionCommitted={(summary) => {
                        setLastReturnCue(displayPresentation.returnCue)
                        setLastDecisionType(displayDecision.type)
                        setCompletedSummary(summary)
                        setCompletedDecision({
                          decision: displayDecision,
                          presentation: displayPresentation,
                        })
                        if (VOTE_DECISION_TYPES.has(displayDecision.type)) {
                          dispatch(setConfessionalMusicMode('vote-committed'))
                        }
                        if (onCinematicDecisionCommitted) {
                          cinematicNavigationAllowed.current = true
                          if (!onCinematicDecisionCommitted(displayDecision.type))
                            cinematicNavigationAllowed.current = false
                        }
                      }}
                    />
                  )}
                </div>
              ) : (
                <div className="diary-room__bubble diary-room__bubble--bb">
                  <span className="diary-room__bubble-author">📺 The Big Eye</span>
                  <span className="diary-room__bubble-text">Your decision has been recorded.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  )
}
