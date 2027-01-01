import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { usePresentationReducedMotion } from '../../services/presentation/usePresentationReducedMotion'
import AnimatedVoteResultsModal, {
  type AnimatedVoteResultsModalProps,
} from '../AnimatedVoteResultsModal/AnimatedVoteResultsModal'
import TvAnnouncementOverlay, {
  type Announcement,
} from './TvAnnouncementOverlay/TvAnnouncementOverlay'
import './LiveVoteSpotlight.css'

const MOVE_MS = 420

interface Props {
  anchorRef: RefObject<HTMLDivElement | null>
  result: AnimatedVoteResultsModalProps | null | undefined
  resultKey?: string
  keepForVerdict?: boolean
  verdict: { announcement: Announcement; onDismiss: () => void } | null
}

function measureSpotlight(anchor: HTMLDivElement): CSSProperties {
  const dock = anchor.getBoundingClientRect()
  const frame = anchor.closest('.game-screen-shell')?.getBoundingClientRect()
  const viewport = window.visualViewport
  const viewportX = viewport?.offsetLeft ?? 0
  const viewportY = viewport?.offsetTop ?? 0
  const viewportWidth = viewport?.width ?? window.innerWidth
  const viewportHeight = viewport?.height ?? window.innerHeight
  const viewportRight = viewportX + viewportWidth
  const viewportBottom = viewportY + viewportHeight
  const left = Math.max(viewportX, frame?.left ?? viewportX)
  const top = Math.max(viewportY, frame?.top ?? viewportY)
  const width = Math.min(viewportRight, frame?.right ?? viewportRight) - left
  const height = Math.min(viewportBottom, frame?.bottom ?? viewportBottom) - top
  const panelWidth = Math.min(width - 24, Math.max(420, width * 0.64), 660)
  const panelHeight = Math.min(Math.max(220, panelWidth * 0.53), height * 0.67, 350)

  return {
    '--vote-dock-x': `${dock.left + dock.width / 2}px`,
    '--vote-dock-y': `${dock.top + dock.height / 2}px`,
    '--vote-dock-width': `${dock.width}px`,
    '--vote-dock-height': `${dock.height}px`,
    '--vote-focus-x': `${left + width / 2}px`,
    '--vote-focus-y': `${top + height / 2}px`,
    '--vote-focus-width': `${panelWidth}px`,
    '--vote-focus-height': `${panelHeight}px`,
    '--vote-focus-duration': `${MOVE_MS}ms`,
  } as CSSProperties
}

/** Lift the live results from the bezel and finish the return before advancing the ceremony. */
export default function LiveVoteSpotlight({
  anchorRef,
  result,
  resultKey,
  keepForVerdict,
  verdict,
}: Props) {
  const reduceMotion = usePresentationReducedMotion()
  const [geometry, setGeometry] = useState<CSSProperties>()
  const [stage, setStage] = useState<'docked' | 'focused' | 'returning'>('docked')
  const finishTimer = useRef<number | null>(null)

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const measure = () => setGeometry(measureSpotlight(anchor))
    const frame = anchor.closest('.game-screen-shell')
    const viewport = window.visualViewport
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(anchor)
    if (frame) observer?.observe(frame)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    viewport?.addEventListener('resize', measure)
    viewport?.addEventListener('scroll', measure)
    measure()

    // Let the browser paint the starting rectangle before changing its position.
    let animationFrame = requestAnimationFrame(() => {
      animationFrame = requestAnimationFrame(() => {
        setStage((current) => (current === 'docked' ? 'focused' : current))
      })
    })
    return () => {
      cancelAnimationFrame(animationFrame)
      if (finishTimer.current !== null) {
        window.clearTimeout(finishTimer.current)
        finishTimer.current = null
      }
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
      viewport?.removeEventListener('resize', measure)
      viewport?.removeEventListener('scroll', measure)
    }
  }, [anchorRef])

  function returnToStream(complete: () => void) {
    if (reduceMotion) {
      complete()
      return
    }
    if (finishTimer.current !== null) return
    setStage('returning')
    finishTimer.current = window.setTimeout(complete, MOVE_MS)
  }

  return createPortal(
    <div
      className="live-vote-spotlight"
      data-stage={stage}
      data-reduced-motion={reduceMotion || undefined}
      style={geometry}
    >
      <div className="live-vote-spotlight__backdrop" aria-hidden="true" />
      <div className="live-vote-spotlight__panel">
        {verdict ? (
          <TvAnnouncementOverlay
            announcement={verdict.announcement}
            onDismiss={() => returnToStream(verdict.onDismiss)}
            showInfoButton={false}
          />
        ) : (
          result && (
            <AnimatedVoteResultsModal
              key={resultKey}
              {...result}
              onDone={keepForVerdict ? result.onDone : () => returnToStream(result.onDone)}
              onTiebreakerRequired={
                result.onTiebreakerRequired &&
                ((ids) => {
                  const finish = result.onTiebreakerRequired
                  if (!finish) return
                  if (keepForVerdict) finish(ids)
                  else returnToStream(() => finish(ids))
                })
              }
              spotlight
            />
          )
        )}
      </div>
    </div>,
    document.body
  )
}
