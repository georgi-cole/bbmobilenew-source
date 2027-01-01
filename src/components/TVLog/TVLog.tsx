import { useCallback, useEffect, useMemo, useState, type CSSProperties, type UIEvent } from 'react'
import { createPortal } from 'react-dom'
import type { TvEvent } from '../../types'
import { useRefinedGameChrome } from '../../hooks/useRefinedGameChrome'
import { useI18n } from '../../i18n'
import { normalizeGameCopy, tease } from '../../utils/tvLogTemplates'
import GameBackButton from '../ui/GameBackButton/GameBackButton'
import type { HouseStoryLogEntry } from './useHouseStoryLog'
import './TVLog.css'

const MAX_ADAPTIVE_VISIBLE_ROWS = 3
const INITIAL_LOG_EVENT_WINDOW = 60
const LOG_EVENT_WINDOW_STEP = 50
type ActivityFilter = 'all' | 'stories' | TvEvent['type']
type LogEntry = TvEvent | HouseStoryLogEntry
const EMPTY_STORIES: readonly HouseStoryLogEntry[] = []

const TYPE_ICONS: Record<TvEvent['type'], string> = {
  game: '🎮',
  social: '💬',
  vote: '🗳️',
  twist: '🌀',
  diary: '📖',
}
const TYPE_LABELS: Record<TvEvent['type'], string> = {
  game: 'Game',
  social: 'Social',
  vote: 'Vote',
  twist: 'Shock',
  diary: 'Diary',
}
const FILTERS: Array<{ value: ActivityFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'game', label: 'Game' },
  { value: 'social', label: 'Social' },
  { value: 'vote', label: 'Votes' },
  { value: 'twist', label: 'Shocks' },
  { value: 'diary', label: 'Diary' },
]

export interface TVLogProps {
  entries: TvEvent[]
  storyEntries?: readonly HouseStoryLogEntry[]
  mainTVMessage?: string
  maxVisible?: number
  mobileTwoLineMode?: boolean
  inlineVisible?: boolean
  expandedInline?: boolean
  launcherHidden?: boolean
  launcherSuppressed?: boolean
  suppressLauncher?: boolean
  /** Controlled opening for a launcher rendered outside this component. */
  forceOpen?: boolean
  onLogOpenChange?: (open: boolean) => void
}

function formatEventAge(timestamp: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  if (minutes < 1) return 'Now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

function isRedundantSocialSessionTally(event: TvEvent): boolean {
  return (
    event.type === 'diary' &&
    event.source === 'manual' &&
    event.channels?.includes('dr') === true &&
    /^📋\s*Day\s+\d+:\s+\d+\s+social action\(s\)\s+—\s+\d+ successes?,\s+\d+ failures?\.$/i.test(
      event.text.trim()
    )
  )
}

export default function TVLog({
  entries,
  storyEntries = EMPTY_STORIES,
  mainTVMessage,
  maxVisible = MAX_ADAPTIVE_VISIBLE_ROWS,
  mobileTwoLineMode = false,
  inlineVisible = false,
  expandedInline = false,
  launcherHidden = false,
  launcherSuppressed = false,
  suppressLauncher = false,
  forceOpen,
  onLogOpenChange,
}: TVLogProps) {
  const refined = useRefinedGameChrome()
  const { language } = useI18n()
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')
  const [renderedEventCount, setRenderedEventCount] = useState(INITIAL_LOG_EVENT_WINDOW)
  const [uncontrolledLogOpen, setUncontrolledLogOpen] = useState(false)
  const logOpen = forceOpen ?? uncontrolledLogOpen
  const setLogOpen = useCallback(
    (open: boolean) => {
      if (!open) setActivityFilter((current) => (current === 'stories' ? 'all' : current))
      if (forceOpen === undefined) setUncontrolledLogOpen(open)
      onLogOpenChange?.(open)
    },
    [forceOpen, onLogOpenChange]
  )
  const effectiveMaxVisible = Math.max(1, maxVisible)

  const normalEntries = useMemo(() => {
    const normalizedMainTvMessage = mainTVMessage ? normalizeGameCopy(mainTVMessage) : undefined
    const withoutSessionTallies = entries.filter((entry) => !isRedundantSocialSessionTally(entry))
    return !normalizedMainTvMessage || entries.length <= 1
      ? withoutSessionTallies
      : normalizeGameCopy(withoutSessionTallies[0]?.text ?? '') === normalizedMainTvMessage
        ? withoutSessionTallies.slice(1)
        : withoutSessionTallies
  }, [entries, mainTVMessage])
  const visible: readonly LogEntry[] =
    activityFilter === 'stories'
      ? storyEntries
      : activityFilter === 'all'
        ? normalEntries
        : normalEntries.filter((entry) => entry.type === activityFilter)
  const latestStory = storyEntries[0]
  const featuredStory = latestStory?.recent ? latestStory : undefined
  const inlineEntries = useMemo(
    () =>
      featuredStory
        ? [featuredStory, ...normalEntries.filter(({ id }) => id !== featuredStory.id)]
        : normalEntries,
    [featuredStory, normalEntries]
  )
  const loadOlderEvents = useCallback(() => {
    const limit = featuredStory ? Math.max(visible.length, inlineEntries.length) : visible.length
    setRenderedEventCount((count) => Math.min(limit, count + LOG_EVENT_WINDOW_STEP))
  }, [featuredStory, visible.length, inlineEntries.length])

  const loadOlderEventsOnScroll = useCallback(
    (event: UIEvent<HTMLUListElement>) => {
      const list = event.currentTarget
      if (list.scrollHeight - list.scrollTop - list.clientHeight <= 48) loadOlderEvents()
    },
    [loadOlderEvents]
  )

  useEffect(() => {
    if (!logOpen) return undefined
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLogOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [logOpen, setLogOpen])

  useEffect(() => {
    // `launcherSuppressed` only hides TVLog's floating launcher when another
    // control (such as the roster Log button) owns opening the modal. It must
    // not close that modal after the owner dispatches the open event.
    if (!suppressLauncher) return undefined
    const closeTimer = window.setTimeout(() => setLogOpen(false), 0)
    return () => window.clearTimeout(closeTimer)
  }, [setLogOpen, suppressLauncher])

  useEffect(() => {
    const openFromRoster = () => setLogOpen(true)
    ;(window as Window & { __openTVGameLog?: () => void }).__openTVGameLog = openFromRoster
    window.addEventListener('tv:open-game-log', openFromRoster)
    document.addEventListener('tv:open-game-log', openFromRoster)
    return () => {
      delete (window as Window & { __openTVGameLog?: () => void }).__openTVGameLog
      window.removeEventListener('tv:open-game-log', openFromRoster)
      document.removeEventListener('tv:open-game-log', openFromRoster)
    }
  }, [setLogOpen])

  function toggleExpand(id: string) {
    setExpandedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const openFullLogFromInlineFeed = expandedInline || (refined && inlineVisible)

  const activityContent = (isInlineFeed = false, showToolbar = true) => {
    const feed = isInlineFeed && latestStory ? inlineEntries : visible
    const renderedEvents = feed.slice(0, renderedEventCount)
    const filters = latestStory
      ? [
          ...FILTERS.slice(0, 1),
          { value: 'stories' as const, label: language.startsWith('bg') ? 'Истории' : 'Stories' },
          ...FILTERS.slice(1),
        ]
      : FILTERS
    return (
      <>
        {showToolbar && (
          <div className="tv-log__toolbar">
            <div className="tv-log__heading-group">
              <span className="tv-log__heading" id="tv-log-heading">
                Game log
              </span>
              <span className="tv-log__count" aria-label={`${feed.length} visible events`}>
                {feed.length}
              </span>
            </div>
            <div className="tv-log__filters" role="group" aria-label="Filter game events">
              {filters.map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  className={`tv-log__filter${activityFilter === filter.value ? ' tv-log__filter--active' : ''}`}
                  aria-pressed={activityFilter === filter.value}
                  onClick={() => {
                    setActivityFilter(filter.value)
                    setRenderedEventCount(INITIAL_LOG_EVENT_WINDOW)
                  }}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <ul
          className="tv-log"
          data-testid="tv-feed"
          data-total-events={feed.length}
          data-rendered-events={renderedEvents.length}
          data-mobile-two-line={mobileTwoLineMode ? 'true' : undefined}
          style={{ '--tv-log-max-vis': effectiveMaxVisible } as CSSProperties}
          aria-label="Game event log"
          onScroll={loadOlderEventsOnScroll}
        >
          {feed.length === 0 && (
            <li className="tv-log__item tv-log__item--empty" aria-live="polite">
              <span className="tv-log__icon" aria-hidden="true">
                •
              </span>
              <span className="tv-log__text">No matching events yet</span>
            </li>
          )}
          {renderedEvents.map((event) => {
            const isExpanded = expandedIds.has(event.id)
            const story = 'day' in event ? event : undefined
            const normalizedText = normalizeGameCopy(event.text)
            const displayText = isExpanded ? normalizedText : tease(event.text)
            return (
              <li
                key={event.id}
                className={`tv-log__item tv-log__item--${event.type}${isExpanded ? ' tv-log__item--expanded' : ''}`}
              >
                <button
                  type="button"
                  className="tv-log__event"
                  onClick={() => {
                    if (isInlineFeed) {
                      if (story) {
                        setActivityFilter('stories')
                        setExpandedIds((previous) => new Set(previous).add(story.id))
                      }
                      setLogOpen(true)
                    } else {
                      toggleExpand(event.id)
                    }
                  }}
                  aria-expanded={isInlineFeed ? undefined : isExpanded}
                  aria-label={
                    isInlineFeed
                      ? `Open game log from ${story?.headline ?? TYPE_LABELS[event.type]} event: ${normalizedText}`
                      : `${story?.label ?? TYPE_LABELS[event.type]} event: ${normalizedText}`
                  }
                >
                  <span className="tv-log__icon" aria-hidden="true">
                    {TYPE_ICONS[event.type]}
                  </span>
                  <span className="tv-log__copy">
                    <span className="tv-log__type">{story?.label ?? TYPE_LABELS[event.type]}</span>
                    <span className="tv-log__text">
                      {story && isInlineFeed && <strong>{story.headline} · </strong>}
                      {displayText}
                    </span>
                  </span>
                  {'timestamp' in event ? (
                    <time
                      className="tv-log__time"
                      dateTime={new Date(event.timestamp).toISOString()}
                    >
                      {formatEventAge(event.timestamp)}
                    </time>
                  ) : (
                    <span className="tv-log__time">{event.day}</span>
                  )}
                </button>
              </li>
            )
          })}
          {renderedEvents.length < feed.length && (
            <li className="tv-log__load-more-row">
              <button type="button" className="tv-log__load-more" onClick={loadOlderEvents}>
                Load earlier events ({feed.length - renderedEvents.length} remaining)
              </button>
            </li>
          )}
        </ul>
      </>
    )
  }

  const logModal =
    logOpen &&
    createPortal(
      <div className="tv-log-modal__backdrop" role="presentation" onClick={() => setLogOpen(false)}>
        <section
          className="tv-log-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tv-log-modal-title"
          onClick={(event) => event.stopPropagation()}
        >
          <header className="tv-log-modal__header">
            <div>
              <span className="tv-log-modal__eyebrow">Hub history</span>
              <h2 id="tv-log-modal-title">Game log</h2>
            </div>
            <GameBackButton
              className="tv-log-modal__close"
              label="Close game log"
              onClick={() => setLogOpen(false)}
            />
          </header>
          {activityContent()}
        </section>
      </div>,
      document.body
    )

  if (expandedInline || !refined || inlineVisible) {
    return (
      <>
        <section
          className={`tv-log-shell${expandedInline ? ' tv-log-shell--expanded' : refined ? ' tv-log-shell--inline' : ''}`}
          aria-label={expandedInline ? 'Recent game events' : undefined}
          aria-labelledby={expandedInline ? undefined : 'tv-log-heading'}
        >
          {expandedInline && (
            <header className="tv-log__summary">
              <h3>Game log</h3>
              <button
                type="button"
                data-onboarding-target="game-log"
                onClick={() => setLogOpen(true)}
              >
                View all <span aria-hidden="true">↗</span>
              </button>
            </header>
          )}
          {activityContent(openFullLogFromInlineFeed, !expandedInline)}
        </section>
        {logModal}
      </>
    )
  }

  return (
    <>
      {!suppressLauncher && !launcherSuppressed && (
        <button
          type="button"
          className={`tv-log__launcher${launcherHidden ? ' tv-log__launcher--hidden' : ''}`}
          aria-label={`Open game log, ${entries.length} events`}
          onClick={() => setLogOpen(true)}
        >
          <span aria-hidden="true">☷</span>
          <span>Log</span>
        </button>
      )}
      {logModal}
    </>
  )
}
