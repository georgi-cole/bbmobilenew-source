import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'
import {
  PRACTICE_STEPS,
  PRACTICE_STEP_ORDER,
  type PracticeAction,
  type PracticeStep,
} from './practiceDaySteps'
import './PracticeDay.css'

const ASSETS = `${import.meta.env.BASE_URL}assets/`
const HUBMATES = ['Aria', 'Finn', 'Ivy', 'Jax', 'Kai', 'Noa'] as const
type Hubmate = (typeof HUBMATES)[number]

const TAP_SEQUENCE = [1, 0, 2]
const DOCK: ReadonlyArray<{ action: PracticeAction; label: string; icon: string }> = [
  { action: 'social', label: 'Social', icon: 'fab_icon_social_clean.svg' },
  { action: 'incoming', label: 'Incoming', icon: 'fab_icon_inbox_clean.svg' },
  { action: 'play', label: 'Play', icon: 'fab_center_play_clean.svg' },
  { action: 'confessional', label: 'Confessional', icon: 'fab_icon_confessional_clean.svg' },
]

function Portrait({ name }: { name: Hubmate | 'You' }) {
  return (
    <img
      className="practice-day__portrait"
      src={`${ASSETS}skins/${name === 'You' ? 'You.png' : `${name}_avatar.webp`}`}
      alt=""
      draggable={false}
    />
  )
}

function HubmateChoices({
  players,
  onChoose,
  selected,
  limit,
  verb,
}: {
  players: readonly Hubmate[]
  onChoose: (name: Hubmate) => void
  selected?: readonly Hubmate[]
  limit?: number
  verb?: string
}) {
  return (
    <div className="practice-day__choices">
      {players.map((name) => {
        const pressed = selected?.includes(name)
        return (
          <button
            key={name}
            type="button"
            className="practice-day__choice"
            aria-label={verb ? `${verb} ${name}` : undefined}
            aria-pressed={pressed}
            disabled={limit !== undefined && selected?.length === limit && !pressed}
            onClick={() => onChoose(name)}
          >
            <Portrait name={name} />
            {name}
          </button>
        )
      })}
    </div>
  )
}

export default function PracticeDay() {
  const navigate = useNavigate()
  const location = useLocation()
  const [phase, setPhase] = useState<PracticeStep>('arrival')
  const [leadFeedback, setLeadFeedback] = useState('')
  const [taps, setTaps] = useState(0)
  const [socialPartner, setSocialPartner] = useState<Hubmate | null>(null)
  const [nominees, setNominees] = useState<Hubmate[]>([])
  const [saved, setSaved] = useState<Hubmate | null>(null)
  const [replacement, setReplacement] = useState<Hubmate | null>(null)
  const [heardOut, setHeardOut] = useState(false)
  const [vote, setVote] = useState<Hubmate | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const step = PRACTICE_STEPS[phase]
  const stepIndex = PRACTICE_STEP_ORDER.indexOf(phase)
  const nextDay = phase === 'morning'
  const didEliminate = phase === 'elimination' || nextDay
  const block = nominees.filter((name) => name !== saved)
  if (replacement) block.push(replacement)
  const roster = HUBMATES.filter((name) => !didEliminate || name !== vote)
  const showsNominations = stepIndex > PRACTICE_STEP_ORDER.indexOf('nominate') && !nextDay
  const hasLead = stepIndex > PRACTICE_STEP_ORDER.indexOf('lead') && !nextDay

  useEffect(() => {
    headingRef.current?.focus()
  }, [phase])

  function exitTutorial() {
    if (location.state?.fromHelpMenu === true) {
      void navigate(-1)
      return
    }
    void navigate('/?menu=how-to-play', { replace: true })
  }

  function toggleNominee(name: Hubmate) {
    setNominees((current) =>
      current.includes(name) ? current.filter((entry) => entry !== name) : [...current, name]
    )
  }

  function playLeadHand(hand: 'Rock' | 'Paper' | 'Scissors') {
    if (hand === 'Rock') {
      setPhase('socialWindow')
      return
    }
    setLeadFeedback(
      hand === 'Paper' ? 'Scissors cuts Paper. Try again.' : 'Two matching hands tie. Try again.'
    )
  }

  function tapSafetyPad() {
    const next = taps + 1
    setTaps(next)
    if (next === TAP_SEQUENCE.length) setPhase('safetyAlert')
  }

  function respondToRequest(accept: boolean) {
    setHeardOut(accept)
    setPhase('liveVote')
  }

  function renderChoices() {
    switch (phase) {
      case 'lead':
        return (
          <>
            <div className="practice-day__choices">
              {(['Rock', 'Paper', 'Scissors'] as const).map((hand) => (
                <button
                  type="button"
                  className="practice-day__choice"
                  key={hand}
                  onClick={() => playLeadHand(hand)}
                >
                  {hand}
                </button>
              ))}
            </div>
            {leadFeedback && <p role="status">{leadFeedback}</p>}
          </>
        )
      case 'social':
        return (
          <>
            <HubmateChoices
              players={['Aria', 'Ivy']}
              selected={socialPartner ? [socialPartner] : []}
              onChoose={setSocialPartner}
            />
            <button
              type="button"
              className="practice-day__confirm"
              disabled={!socialPartner}
              onClick={() => setPhase('nominationAlert')}
            >
              Compliment · 1 Energy
            </button>
          </>
        )
      case 'nominate':
        return (
          <>
            <HubmateChoices
              players={HUBMATES}
              selected={nominees}
              limit={2}
              onChoose={toggleNominee}
            />
            <div className="practice-day__confirm-row">
              <span role="status">{nominees.length} of 2 selected</span>
              <button
                type="button"
                className="practice-day__confirm"
                disabled={nominees.length !== 2}
                onClick={() => setPhase('safetyBrief')}
              >
                Confirm nominees
              </button>
            </div>
          </>
        )
      case 'safety':
        return (
          <>
            <div className="practice-day__choices">
              {TAP_SEQUENCE.map((pad, index) => {
                const lit = index === TAP_SEQUENCE[taps]
                return (
                  <button
                    key={pad}
                    type="button"
                    className="practice-day__choice"
                    aria-label={`Pad ${index + 1}${lit ? ', lit' : ''}`}
                    data-lit={lit}
                    disabled={!lit}
                    onClick={tapSafetyPad}
                  >
                    {lit ? 'Tap' : index + 1}
                  </button>
                )
              })}
            </div>
            <p role="status">
              {taps} of {TAP_SEQUENCE.length} taps
            </p>
          </>
        )
      case 'save':
        return (
          <>
            <HubmateChoices
              players={nominees}
              verb="Save"
              onChoose={(name) => {
                setSaved(name)
                setPhase('replace')
              }}
            />
            <button
              type="button"
              className="practice-day__choice"
              onClick={() => setPhase('campaign')}
            >
              Keep both nominees
            </button>
          </>
        )
      case 'replace':
        return (
          <HubmateChoices
            players={HUBMATES.filter((name) => !nominees.includes(name))}
            verb="Nominate"
            onChoose={(name) => {
              setReplacement(name)
              setPhase('campaign')
            }}
          />
        )
      case 'incoming':
        return (
          <>
            <p className="practice-day__message">
              <strong>{socialPartner}</strong> “Can we talk about who might be in trouble tonight?”
            </p>
            <div className="practice-day__choices">
              <button
                className="practice-day__choice"
                type="button"
                onClick={() => respondToRequest(false)}
              >
                Decline
              </button>
              <button
                className="practice-day__confirm"
                type="button"
                onClick={() => respondToRequest(true)}
              >
                Hear them out
              </button>
            </div>
          </>
        )
      case 'ballot':
        return (
          <>
            <HubmateChoices
              players={block}
              selected={vote ? [vote] : []}
              onChoose={setVote}
              verb="Vote to eliminate"
            />
            <button
              type="button"
              className="practice-day__confirm"
              disabled={!vote}
              onClick={() => setPhase('elimination')}
            >
              Confirm vote
            </button>
          </>
        )
      default:
        return null
    }
  }

  const broadcastDetails: Partial<Record<PracticeStep, string>> = {
    nominationAlert: `${socialPartner} appreciated the compliment. −1 Energy.`,
    safetyBrief: `${nominees.join(' and ')} are on the block.`,
    replace: `${saved} is safe. One spot is open.`,
    campaign: `${block.join(' and ')} face the vote.`,
    liveVote: heardOut
      ? `${socialPartner} thanked you for listening.`
      : `${socialPartner} took the conversation elsewhere.`,
    elimination: `${vote} has been eliminated.`,
    morning: `${roster.length + 1} Hubmates remain.`,
  }
  const broadcastDetail = broadcastDetails[phase]

  return (
    <section className="practice-day" aria-labelledby="practice-day-title">
      <header className="practice-day__header">
        <GameBackButton label="Exit tutorial" onClick={exitTutorial} />
        <div>
          <h1 id="practice-day-title">Day 1 tutorial</h1>
          <progress
            aria-label="Tutorial progress"
            max={PRACTICE_STEP_ORDER.length}
            value={stepIndex + 1}
          />
        </div>
        <span className="practice-day__day">Day {nextDay ? 2 : 1}</span>
      </header>

      <div className="practice-day__tv">
        <img
          className="practice-day__scenery"
          src={`${ASSETS}cinematic-backgrounds/rules-hub-morning.webp`}
          alt=""
        />
        <span className="practice-day__station">The Big Eye TV</span>
        <strong>{step.broadcast}</strong>
        {broadcastDetail && <p>{broadcastDetail}</p>}
      </div>

      <ul className="practice-day__roster" aria-label="Hubmates still in the game">
        <li data-status={hasLead ? 'leader' : undefined}>
          <Portrait name="You" />
          <span>You</span>
          {hasLead && <small aria-label="Leader of the Hub">LOH</small>}
        </li>
        {roster.map((name) => {
          const nominated = showsNominations && block.includes(name)
          const protectedBySafety = !nextDay && name === saved
          const status = nominated ? 'block' : protectedBySafety ? 'safe' : undefined
          return (
            <li key={name} data-status={status}>
              <Portrait name={name} />
              <span>{name}</span>
              {nominated && <small>Block</small>}
              {protectedBySafety && <small>Safe</small>}
            </li>
          )
        })}
      </ul>

      <div className="practice-day__guide">
        <h2 tabIndex={-1} ref={headingRef}>
          {step.title}
        </h2>
        <p>{step.copy}</p>
      </div>

      {phase === 'elimination' && (
        <details className="practice-day__log">
          <summary>Game Log</summary>
          <ol>
            <li>You won the lead.</li>
            <li>{nominees.join(' and ')} were nominated.</li>
            <li>
              {saved
                ? `You saved ${saved}. ${replacement} took the open spot.`
                : 'You kept both nominees on the block.'}
            </li>
            <li>You broke the tie and eliminated {vote}.</li>
          </ol>
        </details>
      )}

      {!step.action && !nextDay && (
        <div className="practice-day__interaction" data-spotlight="true" key={phase}>
          {renderChoices()}
        </div>
      )}

      {nextDay ? (
        <div className="practice-day__finish">
          <button type="button" className="practice-day__choice" onClick={exitTutorial}>
            Back to How to play
          </button>
          <button
            type="button"
            className="practice-day__confirm"
            onClick={() => navigate('/?menu=play', { replace: true })}
          >
            Play a season
          </button>
        </div>
      ) : (
        <nav className="practice-day__dock" aria-label="Game controls">
          {DOCK.map(({ action, label, icon }) => {
            const nextStep = step.action?.control === action ? step.action.next : null
            return (
              <button
                key={action}
                type="button"
                data-spotlight={nextStep ? 'true' : undefined}
                className="practice-day__dock-button"
                disabled={!nextStep}
                onClick={() => nextStep && setPhase(nextStep)}
              >
                <img src={`${ASSETS}clean_glassy_dock/${icon}`} alt="" />
                {label}
              </button>
            )
          })}
        </nav>
      )}
    </section>
  )
}
