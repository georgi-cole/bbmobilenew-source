import { useEffect, useRef, useState, type CSSProperties } from 'react'
import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import {
  FINN_WHEEL_RESULT,
  getHouseWheelRotation,
  HOUSE_WELCOME_SEQUENCE,
  HOUSE_WHEEL_SECTORS,
  LIA_WHEEL_RESULT,
  PLAYER_WHEEL_RESULT,
  RAE_WHEEL_RESULT,
  type HouseWelcomeBeat,
  type HouseWheelSector,
} from '../../features/houseWelcome'
import { useI18n } from '../../i18n/I18nContext'
import { SoundManager } from '../../services/sound/SoundManager'
import { answerHouseWelcomePact } from '../../social/houseWelcomePact'
import { advanceHouseWelcome } from '../../store/gameSlice'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { retrySavePersistenceWrites } from '../../store/saveStatePersistence'
import { persistCompetitionCheckpoint, persistCurrentRunSnapshot } from '../../store/store'
import type { Player } from '../../types'
import { houseWelcomeCopy, houseWelcomeShots, houseWheelCopy } from './houseWelcomeScript'
import '../../components/IncomingInteractionsInbox/IncomingInteractionsInbox.css'
import './firstHouseWelcome.css'

type CinematicBeat = Exclude<HouseWelcomeBeat, 'done'>

const artUrl = (art: string) =>
  `${import.meta.env.BASE_URL}assets/house_welcome/first-wheel-${art}.webp`

const cues: Partial<Record<CinematicBeat, [string, number]>> = {
  arrival: ['tv:ceremony_door', 0.32],
  blackout: ['tv:ceremony_impact', 0.38],
  host: ['tv:ceremony_suspense', 0.36],
  'lia-spin': ['minigame:risk_wheel_spin', 0.34],
  'lia-result': ['ui:risk_wheel_stop_and_bank', 0.34],
  'finn-spin': ['minigame:risk_wheel_spin', 0.38],
  'finn-result': ['ui:risk_wheel_stop_and_bank', 0.44],
  'rae-spin': ['minigame:risk_wheel_spin', 0.42],
  'rae-result': ['tv:ceremony_shield', 0.44],
  'wheel-spinning': ['minigame:risk_wheel_spin', 0.62],
  'wheel-reveal': ['tv:ceremony_shield', 0.73],
}

function PremiereWheel({
  result,
  labels,
  spinning,
  revealed,
  duration,
}: {
  result: HouseWheelSector
  labels: Record<HouseWheelSector, string>
  spinning: boolean
  revealed: boolean
  duration: number
}) {
  const wheelStyle = {
    '--wheel-stop': `${getHouseWheelRotation(result, 6)}deg`,
    '--wheel-duration': `${Math.max(1, duration - 130)}ms`,
  } as CSSProperties
  return (
    <div
      className="house-wheel"
      data-spinning={spinning || undefined}
      data-revealed={revealed || undefined}
      data-result={revealed ? result : undefined}
      style={wheelStyle}
      role="img"
      aria-label={HOUSE_WHEEL_SECTORS.map((sector) => labels[sector]).join(', ')}
    >
      <div className="house-wheel__rim">
        <div className="house-wheel__disc">
          {HOUSE_WHEEL_SECTORS.map((sector, index) => (
            <div
              className="house-wheel__sector"
              key={sector}
              style={{ '--wheel-sector-angle': `${index * 45}deg` } as CSSProperties}
            >
              <span>{labels[sector]}</span>
            </div>
          ))}
          <div className="house-wheel__hub">
            <i />
          </div>
        </div>
      </div>
      <div className="house-wheel__pointer" />
    </div>
  )
}

export default function FirstHouseWelcome() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [unavailableGameId, setUnavailableGameId] = useState('')
  const [spinSave, setSpinSave] = useState<'idle' | 'saving' | 'retry'>('idle')
  const dispatch = useAppDispatch()
  const welcome = useAppSelector((state) => state.game.houseWelcome)
  const gameId = useAppSelector((state) => state.game.gameId)
  const phase = useAppSelector((state) => state.game.phase)
  const players = useAppSelector((state) => state.game.players)
  const reducedMotion = useAppSelector(
    (state) => state.settings.display.reduceMotion || !state.settings.gameUX.animations
  )
  const { language, formatNumber } = useI18n()
  const locale = language === 'bg-BG' ? 'bg' : language === 'fr-FR' ? 'fr' : 'en'
  const words = houseWelcomeCopy[locale]
  const activeBeat =
    phase === 'season_start' && welcome?.beat !== 'done' ? welcome?.beat : undefined
  const shownBeat =
    activeBeat === 'wheel-spinning' && spinSave !== 'idle' ? 'wheel-ready' : activeBeat
  const beat = welcome?.version === 2 ? (shownBeat as CinematicBeat | undefined) : undefined
  const shot = beat ? houseWelcomeShots[beat] : undefined
  const [lia, finn, rae] =
    welcome?.guestIds.map((id) => players.find((player) => player.id === id)) ?? []
  const human = players.find(({ isUser }) => isUser)
  const canPlay = Boolean(beat && shot && lia && finn && rae && human)

  useEffect(() => {
    if (!canPlay || !dialog.current) return
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [canPlay])

  useEffect(() => {
    if (!canPlay) return
    const preload = [...new Set(Object.values(houseWelcomeShots).map(({ art }) => art))].map(
      (art) => {
        const picture = new Image()
        picture.src = artUrl(art)
        return picture
      }
    )
    return () => {
      preload.length = 0
    }
  }, [canPlay])

  useEffect(() => {
    if (!activeBeat) return
    if (!canPlay || !beat || !shot) {
      dispatch(advanceHouseWelcome({ gameId, expected: activeBeat }))
      persistCurrentRunSnapshot()
      return
    }
    if (!shot.ms) return
    const cue = cues[beat]
    const abort = new AbortController()
    if (cue)
      void SoundManager.play(cue[0], { volume: cue[1], signal: abort.signal, durationMs: shot.ms })
    const next = HOUSE_WELCOME_SEQUENCE[HOUSE_WELCOME_SEQUENCE.indexOf(beat) + 1]
    const timer = window.setTimeout(() => {
      dispatch(advanceHouseWelcome({ gameId, expected: beat, next }))
      persistCurrentRunSnapshot()
    }, shot.ms)
    return () => {
      window.clearTimeout(timer)
      abort.abort()
    }
  }, [activeBeat, beat, canPlay, dispatch, gameId, shot])

  if (!beat || !shot || !lia || !finn || !rae || !human) return null

  const precedingBeat = HOUSE_WELCOME_SEQUENCE[HOUSE_WELCOME_SEQUENCE.indexOf(beat) - 1]
  const precedingArt =
    precedingBeat && precedingBeat !== 'done' && precedingBeat !== 'blackout'
      ? houseWelcomeShots[precedingBeat].art
      : undefined

  function skip() {
    if (!beat || activeBeat === 'wheel-spinning') return
    dispatch(advanceHouseWelcome({ gameId, expected: beat }))
    persistCurrentRunSnapshot()
  }

  async function spin() {
    if (spinSave === 'saving') return
    SoundManager.unlockFromGesture()
    if (spinSave === 'retry') retrySavePersistenceWrites()
    setSpinSave('saving')
    dispatch(advanceHouseWelcome({ gameId, expected: 'wheel-ready', next: 'wheel-spinning' }))
    // Reveal the spin only once its starting point can be restored after a reload.
    setSpinSave((await persistCompetitionCheckpoint()) ? 'idle' : 'retry')
  }

  function answer(accept: boolean) {
    if (dispatch(answerHouseWelcomePact(gameId, accept)) === false) setUnavailableGameId(gameId)
  }

  const dialogue: Partial<Record<CinematicBeat, { name?: string; text: string }>> = {
    lia: { name: lia.name, text: words.lia },
    finn: {
      name: finn.name,
      text: words.finn.replace('{remaining}', formatNumber(players.length - 4)),
    },
    rae: { name: rae.name, text: words.rae },
    blackout: { text: words.blackout },
    host: { name: words.host, text: words.announcement },
    'lia-result': { name: lia.name, text: words.liaResult },
    'finn-result': { name: finn.name, text: words.finnResult },
    'rae-result': { name: rae.name, text: words.raeResult },
    'safe-reaction': { name: rae.name, text: words.safeReaction },
  }
  const line = dialogue[beat]
  const rivalTurns: Partial<Record<CinematicBeat, { player: Player; result: HouseWheelSector }>> = {
    'lia-spin': { player: lia, result: LIA_WHEEL_RESULT },
    'finn-spin': { player: finn, result: FINN_WHEEL_RESULT },
    'rae-spin': { player: rae, result: RAE_WHEEL_RESULT },
  }
  const rivalResults: Partial<Record<CinematicBeat, HouseWheelSector>> = {
    'lia-result': LIA_WHEEL_RESULT,
    'finn-result': FINN_WHEEL_RESULT,
    'rae-result': RAE_WHEEL_RESULT,
  }
  const rivalTurn = rivalTurns[beat]
  const wheelTurn = rivalTurn?.player ?? human
  const wheelOutcome = rivalTurn?.result ?? PLAYER_WHEEL_RESULT
  const spinning = Boolean(rivalTurn) || beat === 'wheel-spinning'
  const rivalResult = rivalResults[beat]
  const reveal = beat === 'wheel-reveal'

  return (
    <dialog
      ref={dialog}
      className="house-welcome"
      aria-label={words.title}
      data-beat={beat}
      data-motion={reducedMotion ? 'off' : 'on'}
      onCancel={(event) => {
        event.preventDefault()
        skip()
      }}
    >
      <div className="house-welcome__scene" key={shot.art} aria-hidden="true">
        {precedingArt && precedingArt !== shot.art && (
          <img
            className="house-welcome__plate house-welcome__plate--outgoing"
            src={artUrl(precedingArt)}
            alt=""
          />
        )}
        <img className="house-welcome__plate" src={artUrl(shot.art)} alt="" />
      </div>
      <div className="house-welcome__lighting" aria-hidden="true" />
      {shot.art === 'wheel' && (
        <div className="house-welcome__wheel-stage">
          <div className="house-welcome__wheel-heading">
            <p>{words.wheel}</p>
            <strong>{wheelTurn.name}</strong>
          </div>
          <PremiereWheel
            spinning={spinning}
            revealed={reveal}
            result={wheelOutcome}
            labels={houseWheelCopy[locale]}
            duration={shot.ms}
          />
        </div>
      )}
      {beat === 'arrival' && <h1 className="house-welcome__title">{words.title}</h1>}
      {line && (
        <div className="house-welcome__caption" key={beat} aria-live="polite">
          {rivalResult && (
            <span className="house-welcome__outcome" data-safe={rivalResult === RAE_WHEEL_RESULT}>
              {houseWheelCopy[locale][rivalResult]}
            </span>
          )}
          {line.name && <strong>{line.name}</strong>}
          <p>{line.text}</p>
        </div>
      )}
      {beat === 'wheel-ready' && (
        <div className="house-welcome__choice">
          <p>{words.yourTurn}</p>
          <button
            type="button"
            className="house-welcome__spin"
            disabled={spinSave === 'saving'}
            onClick={() => void spin()}
          >
            {spinSave === 'saving'
              ? words.savingSpin
              : spinSave === 'retry'
                ? words.retrySpin
                : words.spin}
          </button>
        </div>
      )}
      {reveal && (
        <div className="house-welcome__decision" aria-live="polite">
          <strong>{words.safe}</strong>
          <p>{words.safeExplanation}</p>
        </div>
      )}
      {beat === 'pact' && (
        <section className="inbox-item house-welcome__offer" aria-label={words.pactTitle}>
          <div className="inbox-item__header">
            <PlayerAvatar player={lia} size="sm" showRelationshipOutline={false} />
            <div className="inbox-item__title">
              <span className="inbox-item__from">{lia.name}</span>
              <span className="inbox-item__type">{words.pactTitle}</span>
            </div>
          </div>
          <p className="inbox-item__text">{words.pact}</p>
          <div className="inbox-item__actions inbox-item__actions--stacked">
            {unavailableGameId === gameId ? (
              <button type="button" className="inbox-action" onClick={skip}>
                {words.continue}
              </button>
            ) : (
              <>
                <button type="button" className="inbox-action" onClick={() => answer(true)}>
                  {words.accept}
                </button>
                <button type="button" className="inbox-action" onClick={() => answer(false)}>
                  {words.decline}
                </button>
              </>
            )}
          </div>
        </section>
      )}
    </dialog>
  )
}
