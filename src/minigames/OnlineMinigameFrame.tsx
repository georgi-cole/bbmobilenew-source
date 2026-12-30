import { Capacitor } from '@capacitor/core'
import { useEffect, useRef } from 'react'
import { loadPublishedOnlineMinigameHtml } from '../content/publishedContent'
import type { OnlineMinigameLaunch } from './onlineRotation'
import type { ReactMinigameCompletion } from './competitionResult'
import type { MinigameStrategicContext } from '../ai/competition/allianceMinigameStrategy'
import {
  createOnlineStandingsContext,
  parseOnlineStandings,
  type OnlineParticipant,
} from './onlineStandings'

const START_TIMEOUT_MS = 3_000
const FINISH_GRACE_MS = 1_500
const DOCUMENT_POLICY =
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="` +
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; ` +
  `img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'">`

function isolatedDocument(html: string): string {
  const documentSource = JSON.stringify(
    DOCUMENT_POLICY + html.replace(/^<!doctype html>/i, '')
  ).replaceAll('<', '\\u003c')
  // Android's legacy Capacitor bridge can expose native calls to every frame.
  // This trusted script checks the sandbox before any downloaded script runs.
  return `${DOCUMENT_POLICY}<script>
    if (typeof window.androidBridge?.postMessage === 'function') {
      parent.postMessage({ type: 'big-eye:minigame:unavailable' }, '*');
    } else {
      setTimeout(() => {
        document.open();
        document.write(${documentSource});
        document.close();
      }, 0);
    }
  </script>`
}

export default function OnlineMinigameFrame({
  game,
  title,
  seed,
  timeLimitMs,
  participants,
  strategy,
  onStart,
  onFinish,
  onUnavailable,
}: {
  game: OnlineMinigameLaunch
  title: string
  seed: number
  timeLimitMs: number
  participants: readonly OnlineParticipant[]
  strategy: MinigameStrategicContext
  onStart: () => void
  onFinish: (score: number, completion?: ReactMinigameCompletion) => void
  onUnavailable: () => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const callbacks = useRef({ onStart, onFinish, onUnavailable })
  const launchInputs = useRef({ participants, strategy })

  useEffect(() => {
    callbacks.current = { onStart, onFinish, onUnavailable }
    launchInputs.current = { participants, strategy }
  }, [onStart, onFinish, onUnavailable, participants, strategy])

  useEffect(() => {
    const element = frame.current
    if (!element) return
    let stopped = false
    let started = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const standings = game.mode === 'standings'
    const context = standings
      ? createOnlineStandingsContext(
          game,
          launchInputs.current.participants,
          seed,
          launchInputs.current.strategy
        )
      : null

    function finish(score?: number, completion?: ReactMinigameCompletion) {
      if (stopped) return
      stopped = true
      clearTimeout(timeout)
      if (score === undefined) callbacks.current.onUnavailable()
      else callbacks.current.onFinish(score, completion)
    }

    const handleMessage = (event: MessageEvent) => {
      const target = element.contentWindow
      if (stopped || !target || event.source !== target || event.origin !== 'null') return
      const { type, score, results } = event.data ?? {}
      if (type === 'big-eye:minigame:unavailable') finish()
      if (type === 'big-eye:minigame:ready' && !started) {
        started = true
        clearTimeout(timeout)
        timeout = setTimeout(finish, timeLimitMs + FINISH_GRACE_MS)
        callbacks.current.onStart()
        target.postMessage({ type: 'big-eye:minigame:start', seed, timeLimitMs, ...context }, '*')
      }
      if (started && type === 'big-eye:minigame:complete') {
        if (context) {
          const completion = parseOnlineStandings(results, game, context)
          if (completion && completion.rawValue !== undefined)
            finish(completion.rawValue, completion)
          else finish()
        } else if (
          typeof score === 'number' &&
          Number.isFinite(score) &&
          score >= 0 &&
          score <= 100
        ) {
          finish(score)
        }
      }
    }

    const iosBridgeGuard = Reflect.get(window, 'BigEyeOnlineMinigameBridgeGuard') === true
    if ((standings && !context) || (Capacitor.getPlatform() === 'ios' && !iosBridgeGuard)) {
      finish()
      return
    }

    window.addEventListener('message', handleMessage)
    void loadPublishedOnlineMinigameHtml(game).then((html) => {
      if (stopped) return
      if (!html || navigator.onLine === false) {
        finish()
        return
      }
      timeout = setTimeout(finish, START_TIMEOUT_MS)
      element.srcdoc = isolatedDocument(html)
    })

    return () => {
      stopped = true
      clearTimeout(timeout)
      window.removeEventListener('message', handleMessage)
    }
  }, [game, seed, timeLimitMs])

  return (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      style={{ display: 'block', width: '100%', height: '100%', border: 0, background: '#090b16' }}
    />
  )
}
