import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router'
import useSpotlightTarget, { findSpotlightTarget } from '../../onboarding/useSpotlightTarget'
import { PRACTICE_DAY_EXIT } from '../../onboarding/practiceDayRuntime'
import { selectRequiredIncomingDecision } from '../../social/incomingDecisions'
import { selectIncomingInboxOpen, selectSocialPanelOpen } from '../../social/socialSlice'
import { selectActiveConfessionalDecision } from '../../store/confessionalDecisionSelectors'
import { useAppSelector } from '../../store/hooks'
import type { Phase } from '../../types'
import {
  challengeControls,
  confessionalControls,
  confessionalDoor,
  decisionLessons,
  hubFollowups,
  hubLessons,
  inboxLessons,
  incomingDoor,
  playControl,
  socialPanelLessons,
  type PracticeLesson,
} from './practiceDayLessons'
import { startPracticeSpotlightGlimmer } from './practiceSpotlightGlimmer'
import './PracticeDay.css'

const LOG_CLOSE: PracticeLesson = {
  title: 'Review the day',
  copy: 'Filter the log to find votes or announcements. Tap an entry to read the full message, then close the log to return to the Hub.',
  target: '.tv-log-modal__close',
}
const READ_CLOSE: PracticeLesson = { target: '.rcd-read-sheet[open] .rcd-read-sheet__close' }
const OTHER_CONTROLS: PracticeLesson[] = [
  { target: '.ssp__close-btn' },
  { target: 'button[aria-label="Continue to Confessional"]:enabled' },
]

type ActiveLesson = { lesson: PracticeLesson; element: HTMLElement; tipTarget: HTMLElement | null }

function findLesson(...lessons: (PracticeLesson | undefined)[]): ActiveLesson | null {
  for (const lesson of lessons) {
    if (!lesson) continue
    const element = findSpotlightTarget(lesson.target)
    if (element) {
      return {
        lesson,
        element,
        tipTarget: lesson.tipTarget ? findSpotlightTarget(lesson.tipTarget) : null,
      }
    }
  }
  return null
}

function exitPracticeDay(): void {
  window.parent.postMessage(PRACTICE_DAY_EXIT, '*')
}

export default function PracticeDayCoach() {
  const { pathname } = useLocation()
  const phase = useAppSelector((state) => state.game.phase)
  const day = useAppSelector((state) => state.game.week)
  const decision = useAppSelector(selectActiveConfessionalDecision)
  const requiredIncoming = useAppSelector(selectRequiredIncomingDecision)
  const inboxOpen = useAppSelector(selectIncomingInboxOpen)
  const socialOpen = useAppSelector(selectSocialPanelOpen)
  const [active, setActive] = useState<ActiveLesson | null>(null)
  const [dismissedLesson, setDismissedLesson] = useState('')
  const [visitedSocialPhase, setVisitedSocialPhase] = useState<Phase | null>(null)
  const [reviewedLog, setReviewedLog] = useState(false)
  const completionButton = useRef<HTMLButtonElement>(null)

  if (socialOpen && visitedSocialPhase !== phase) setVisitedSocialPhase(phase)
  if (active?.lesson === LOG_CLOSE && !reviewedLog) setReviewedLog(true)

  const decisionLesson = decision && decisionLessons[decision.type]
  const hubLesson = hubLessons[phase]
  const hubFollowup = hubFollowups[phase]
  const moduleVisited = phase === 'week_end' ? reviewedLog : visitedSocialPhase === phase

  useLayoutEffect(() => {
    if (day > 1 || (pathname !== '/game' && pathname !== '/diary-room')) return

    function currentLesson(): ActiveLesson | null {
      if (inboxOpen) return findLesson(...inboxLessons)
      if (socialOpen) return findLesson(...socialPanelLessons)
      if (pathname === '/diary-room') {
        if (document.querySelector('.rcd-read-sheet[open]')) return findLesson(READ_CLOSE)
        if (document.querySelector('.required-confessional__entry-overlay')) return null
        return findLesson(...confessionalControls, decisionLesson ?? undefined)
      }
      if (document.querySelector('.minigame-host')) return findLesson(...challengeControls)
      if (document.querySelector('.tv-log-modal')) return findLesson(LOG_CLOSE)

      const overlayControl = findLesson(...OTHER_CONTROLS)
      if (overlayControl) return overlayControl
      if (findSpotlightTarget('[aria-modal="true"]')) return null
      if (requiredIncoming) return findLesson(incomingDoor)
      if (decisionLesson) return findLesson(confessionalDoor)
      return moduleVisited
        ? findLesson(hubFollowup, hubLesson, playControl)
        : findLesson(hubLesson, hubFollowup, playControl)
    }

    let frame = 0
    function update() {
      frame = 0
      const next = currentLesson()
      setActive((previous) =>
        previous?.element === next?.element &&
        previous?.lesson === next?.lesson &&
        previous?.tipTarget === next?.tipTarget
          ? previous
          : next
      )
    }
    function scheduleUpdate() {
      if (!frame) frame = requestAnimationFrame(update)
    }

    // Stay in sync with local UI state, such as a selected nominee unlocking Confirm.
    const observer = new MutationObserver(scheduleUpdate)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'class',
        'disabled',
        'aria-disabled',
        'aria-hidden',
        'aria-pressed',
        'hidden',
        'open',
      ],
    })
    document.addEventListener('transitionend', scheduleUpdate, true)
    document.addEventListener('animationend', scheduleUpdate, true)
    scheduleUpdate()
    return () => {
      observer.disconnect()
      document.removeEventListener('transitionend', scheduleUpdate, true)
      document.removeEventListener('animationend', scheduleUpdate, true)
      cancelAnimationFrame(frame)
    }
  }, [
    day,
    pathname,
    decisionLesson,
    hubLesson,
    hubFollowup,
    moduleVisited,
    inboxOpen,
    socialOpen,
    requiredIncoming,
  ])

  useLayoutEffect(() => {
    if (day > 1) {
      if (completionButton.current) {
        return startPracticeSpotlightGlimmer(completionButton.current, false, null)
      }
      return
    }
    if (!active) return
    const { element, lesson, tipTarget } = active
    if (lesson.choices) element.setAttribute('data-practice-choices', '')
    else element.setAttribute('data-practice-spotlight', 'action')
    if (element.matches('.rcd-confirm__button')) element.scrollIntoView({ block: 'nearest' })
    tipTarget?.setAttribute('data-practice-spotlight', 'tip')
    const stopGlimmer = startPracticeSpotlightGlimmer(element, Boolean(lesson.choices), tipTarget)
    return () => {
      stopGlimmer()
      element.removeAttribute('data-practice-choices')
      element.removeAttribute('data-practice-spotlight')
      tipTarget?.removeAttribute('data-practice-spotlight')
    }
  }, [active, day, phase])

  const inlineHost =
    pathname === '/diary-room' && decisionLesson && active
      ? document.querySelector<HTMLElement>('[data-practice-decision-coach]')
      : null
  const focusElement = active?.lesson.title && !inlineHost ? active.element : null
  const targetRef = useMemo(() => ({ current: focusElement }), [focusElement])
  const rect = useSpotlightTarget(targetRef)

  useEffect(() => {
    if (pathname === '/') exitPracticeDay()
  }, [pathname])

  if (day > 1) {
    return createPortal(
      <div className="practice-coach__completion">
        <section
          className="practice-coach__card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="practice-complete"
        >
          <h1 id="practice-complete">Day 2 begins</h1>
          <p>
            You've played a full day. The remaining Hubmates compete for the lead again, and your
            relationships carry over into the next vote.
          </p>
          <button
            ref={completionButton}
            type="button"
            className="season-tutorial__primary"
            data-practice-spotlight="action"
            onClick={exitPracticeDay}
            autoFocus
          >
            Back to How to play
          </button>
        </section>
      </div>,
      document.body
    )
  }

  const lesson = inlineHost ? decisionLesson : active?.lesson
  const lessonKey = `${pathname}:${phase}:${requiredIncoming?.id ?? decision?.type ?? ''}:${lesson?.title ?? ''}`
  const showLesson = (inlineHost || rect) && lesson?.title && dismissedLesson !== lessonKey
  const height = window.visualViewport?.height ?? window.innerHeight
  const roomAbove = (rect?.top ?? 0) - 48
  const roomBelow = height - (rect?.bottom ?? height) - 24
  const placeAbove = roomAbove >= 168 || roomAbove > roomBelow
  const lessonStyle = rect
    ? {
        ...(placeAbove ? { bottom: height - rect.top + 10 } : { top: rect.bottom + 10 }),
        maxHeight: Math.max(50, placeAbove ? roomAbove - 10 : roomBelow - 10),
      }
    : undefined
  const lessonCard = showLesson && (
    <section className="practice-coach__card" style={lessonStyle} aria-live="polite">
      <h2>{lesson.title}</h2>
      <p>{lesson.copy}</p>
      {lesson.tip && <p className="practice-coach__tip">{lesson.tip}</p>}
      <button
        type="button"
        className="season-tutorial__secondary"
        onClick={() => setDismissedLesson(lessonKey)}
      >
        Got it
      </button>
    </section>
  )

  return createPortal(
    <aside className="practice-coach" aria-label="Day 1 practice guide">
      <button type="button" className="practice-coach__exit" onClick={exitPracticeDay}>
        Exit tutorial
      </button>
      {inlineHost ? createPortal(lessonCard, inlineHost) : lessonCard}
    </aside>,
    document.body
  )
}
