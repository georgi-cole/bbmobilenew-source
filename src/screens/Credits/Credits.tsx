import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePresentationReducedMotion } from '../../services/presentation/usePresentationReducedMotion'
import { useNavigate, useOutletContext } from 'react-router'
import { isCreditsVideoEnabled } from '../../config/featureFlags'
import { getPublishedCreditsVideoUrl, USE_PUBLISHED_CONTENT } from '../../content/publishedContent'
import {
  fadeOutCreditsSoundtrack,
  getCreditsSoundtrackTime,
  isCreditsSoundtrackPlaying,
  pauseCreditsSoundtrack,
  startCreditsSoundtrackFromGesture,
  stopCreditsSoundtrack,
  syncCreditsSoundtrackToTime,
} from '../../cinematic/audio/creditsSoundtrack'
import { CinematicVideo } from '../../cinematic/media/CinematicVideo'
import {
  CINEMATIC_VIDEO_ASSETS,
  releaseCinematicVideoElement,
  resolveCinematicMediaUrl,
} from '../../cinematic/media/cinematicMedia'
import '../../cinematic/components/cinematic.css'
import {
  CINEMATIC_CONFIG,
  CINEMATIC_CREDITS,
  type CreditCard,
} from '../../cinematic/config/cinematicConfig'
import {
  loadCreditsContent,
  type CreditsContentLoadResult,
} from '../../cinematic/credits/creditsContent'
import CreditsTimeline from './CreditsTimeline'
import {
  PRESENTATION_PRIORITY,
  usePresentationOwner,
} from '../../services/presentation/presentationOwnership'
import CreditsFallback from './CreditsFallback'
import './Credits.css'

const EXIT_FADE_MS = 420
// Bound video startup and stalls so Credits always has a timely live fallback.
// Non-autoplay embeds keep the poster and never attach or decode the video.
const VIDEO_READY_TIMEOUT_MS = 8_000
const VIDEO_STALL_TIMEOUT_MS = 8_000
const DURATION_SECONDS = CINEMATIC_CONFIG.durationInFrames / CINEMATIC_CONFIG.fps

type CreditsProps = {
  /** Starts playback as soon as the credits mount after the finale. */
  autoPlay?: boolean
  /** Called after an embedded credits run finishes or is skipped. */
  onComplete?: () => void
}

export default function Credits({ autoPlay = true, onComplete }: CreditsProps) {
  const reducedMotion = usePresentationReducedMotion()
  const wideFrame = useOutletContext<boolean>() === true && !onComplete
  const stageRef = useRef<HTMLDivElement>(null)
  const [cut, setCut] = useState<'portrait' | 'landscape' | null>(() =>
    wideFrame ? null : 'portrait'
  )
  const landscape = cut === 'landscape'
  const asset =
    CINEMATIC_VIDEO_ASSETS[landscape ? 'credits-background-landscape' : 'credits-background']
  const useVideo = isCreditsVideoEnabled() && !reducedMotion
  const navigate = useNavigate()
  const presentationGroup = onComplete ? 'season-finale' : 'credits'
  const presentationPriority = onComplete
    ? PRESENTATION_PRIORITY.finale
    : PRESENTATION_PRIORITY.credits
  const { isOwner } = usePresentationOwner(presentationGroup, presentationPriority)
  const exitTimeoutRef = useRef<number | null>(null)
  const videoReadyTimeoutRef = useRef<number | null>(null)
  const videoStallTimeoutRef = useRef<number | null>(null)
  const videoFailureHandledRef = useRef(false)
  const videoHasPlayedRef = useRef(false)
  const videoAutoplayRetriedRef = useRef(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const exitStartedRef = useRef(false)
  const exitDeliveredRef = useRef(false)
  const elapsedRef = useRef(getCreditsSoundtrackTime())
  const resumeAfterForegroundRef = useRef(false)
  const [isExiting, setIsExiting] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isForeground, setIsForeground] = useState(() => !document.hidden)
  const [videoReady, setVideoReady] = useState(false)
  const [renderFailed, setRenderFailed] = useState(!useVideo)
  const [hostedVideoUrl, setHostedVideoUrl] = useState<string>()
  const bundledLandscape = landscape && import.meta.env.VITE_CINEMATIC_PACK_EXTERNAL !== 'true'
  const useHostedVideo = USE_PUBLISHED_CONTENT && !bundledLandscape
  const videoSourceAvailable = cut !== null && (!useHostedVideo || Boolean(hostedVideoUrl))
  const [creditCards, setCreditCards] = useState<readonly CreditCard[]>(CINEMATIC_CREDITS)
  const [contentState, setContentState] = useState<CreditsContentLoadResult>(() => ({
    cards: CINEMATIC_CREDITS,
    source: 'fallback',
    url: 'bundled',
  }))

  // Choose the cut using the game frame, which can be wide inside a tall browser.
  // Hold that choice during playback so rotating a tablet cannot restart the video.
  useLayoutEffect(() => {
    if (cut !== null || !isOwner) return
    const frame = window.requestAnimationFrame(() => {
      const stage = stageRef.current
      const fitsLandscape =
        wideFrame &&
        stage &&
        stage.clientHeight > 0 &&
        stage.clientWidth >= stage.clientHeight * 1.25
      setCut(fitsLandscape ? 'landscape' : 'portrait')
    })
    return () => window.cancelAnimationFrame(frame)
  }, [cut, isOwner, wideFrame])

  // Keep the illustrated timeline for the rest of the run after switching away
  // from video so a resize or motion setting change cannot replay the opening.
  if (!useVideo && !renderFailed) setRenderFailed(true)

  const clearVideoTimeouts = useCallback(() => {
    if (videoReadyTimeoutRef.current != null) {
      window.clearTimeout(videoReadyTimeoutRef.current)
      videoReadyTimeoutRef.current = null
    }
    if (videoStallTimeoutRef.current != null) {
      window.clearTimeout(videoStallTimeoutRef.current)
      videoStallTimeoutRef.current = null
    }
  }, [])

  const fallbackToStaticScene = useCallback(() => {
    if (!isOwner || isExiting || exitStartedRef.current || videoFailureHandledRef.current) return
    videoFailureHandledRef.current = true
    clearVideoTimeouts()
    elapsedRef.current = videoRef.current?.currentTime || elapsedRef.current
    releaseCinematicVideoElement(videoRef.current)
    setVideoReady(false)
    setIsPlaying(false)
    setRenderFailed(true)
  }, [clearVideoTimeouts, isExiting, isOwner])

  useEffect(() => {
    if (!useHostedVideo || !cut || !autoPlay || !isOwner || !useVideo || renderFailed || isExiting)
      return
    let active = true
    void getPublishedCreditsVideoUrl(cut).then((url) => {
      if (!active) return
      if (url) setHostedVideoUrl(url)
      else fallbackToStaticScene()
    })
    return () => {
      active = false
    }
  }, [
    autoPlay,
    cut,
    fallbackToStaticScene,
    isExiting,
    isOwner,
    renderFailed,
    useHostedVideo,
    useVideo,
  ])

  const onExit = useCallback(
    (instantBlackout = false) => {
      if (!isOwner || exitStartedRef.current) return
      exitStartedRef.current = true
      clearVideoTimeouts()

      setIsExiting(true)
      setIsPlaying(false)
      if (instantBlackout) {
        releaseCinematicVideoElement(videoRef.current)
        stopCreditsSoundtrack()
      } else {
        fadeOutCreditsSoundtrack(EXIT_FADE_MS)
      }
    },
    [clearVideoTimeouts, isOwner]
  )

  useEffect(() => {
    if (!renderFailed) return
    clearVideoTimeouts()
    videoFailureHandledRef.current = true
  }, [clearVideoTimeouts, renderFailed])

  useEffect(() => {
    if (!isExiting || !isOwner || exitDeliveredRef.current) return undefined
    exitTimeoutRef.current = window.setTimeout(() => {
      exitTimeoutRef.current = null
      exitDeliveredRef.current = true
      releaseCinematicVideoElement(videoRef.current)
      stopCreditsSoundtrack()
      if (onComplete) onComplete()
      else navigate('/')
    }, EXIT_FADE_MS)
    return () => {
      if (exitTimeoutRef.current != null) window.clearTimeout(exitTimeoutRef.current)
      exitTimeoutRef.current = null
    }
  }, [isExiting, isOwner, navigate, onComplete])

  const startVisualPlayback = useCallback(() => {
    const video = videoRef.current
    if (
      video == null ||
      exitStartedRef.current ||
      renderFailed ||
      !useVideo ||
      !videoSourceAvailable ||
      !isOwner ||
      document.hidden
    )
      return

    const soundtrackTime = getCreditsSoundtrackTime()
    if (soundtrackTime > 0.05 && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      video.currentTime = Math.min(soundtrackTime, DURATION_SECONDS - 0.05)
    }

    if (videoStallTimeoutRef.current != null) {
      window.clearTimeout(videoStallTimeoutRef.current)
    }
    videoStallTimeoutRef.current = window.setTimeout(
      fallbackToStaticScene,
      videoHasPlayedRef.current ? VIDEO_STALL_TIMEOUT_MS : VIDEO_READY_TIMEOUT_MS
    )
    void video.play().catch((error) => {
      // A pending play can be aborted by a newer play/seek or by foreground
      // ownership changes. Those do not establish a decoder failure.
      if (
        !video.isConnected ||
        !video.getAttribute('src') ||
        document.hidden ||
        exitStartedRef.current
      )
        return
      if (error?.name === 'AbortError') return
      if (error?.name === 'NotAllowedError' && !videoAutoplayRetriedRef.current) {
        videoAutoplayRetriedRef.current = true
        video.defaultMuted = true
        video.muted = true
        video.setAttribute('muted', '')
        // One automatic retry after asserting the native muted state. A real
        // device playback restriction still falls back without trapping Credits.
        void video.play().catch(() => fallbackToStaticScene())
        return
      }
      fallbackToStaticScene()
      console.warn('[Credits] Background video playback was blocked.', error)
    })
  }, [fallbackToStaticScene, isOwner, useVideo, renderFailed, videoSourceAvailable])

  useEffect(() => {
    if (
      !autoPlay ||
      !isOwner ||
      !useVideo ||
      renderFailed ||
      videoReady ||
      isExiting ||
      !isForeground
    ) {
      return undefined
    }

    const timeout = window.setTimeout(() => {
      const video = videoRef.current
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        setVideoReady(true)
        return
      }
      fallbackToStaticScene()
    }, VIDEO_READY_TIMEOUT_MS)
    videoReadyTimeoutRef.current = timeout

    return () => {
      window.clearTimeout(timeout)
      if (videoReadyTimeoutRef.current === timeout) videoReadyTimeoutRef.current = null
    }
  }, [
    autoPlay,
    isExiting,
    isForeground,
    isOwner,
    useVideo,
    renderFailed,
    fallbackToStaticScene,
    videoReady,
  ])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    void loadCreditsContent({ signal: controller.signal }).then((result) => {
      if (!active) return
      setCreditCards(result.cards)
      setContentState(result)
    })

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  useEffect(() => {
    if (autoPlay && isOwner && useVideo && isForeground && !renderFailed) startVisualPlayback()
  }, [autoPlay, isOwner, useVideo, isForeground, renderFailed, startVisualPlayback])

  // The background video is muted and may autoplay without a gesture, while
  // its separate soundtrack can be blocked by browser autoplay policy. Prime
  // it at mount and retry once on the first real interaction if necessary.
  useEffect(() => {
    if (!autoPlay || !isOwner || isCreditsSoundtrackPlaying()) return
    const tryStartSoundtrack = () => {
      if (isCreditsSoundtrackPlaying()) return
      const visualTime = renderFailed
        ? elapsedRef.current
        : videoRef.current?.currentTime || getCreditsSoundtrackTime()
      void startCreditsSoundtrackFromGesture(visualTime).catch(() => undefined)
    }
    tryStartSoundtrack()
    window.addEventListener('pointerdown', tryStartSoundtrack, { once: true, capture: true })
    return () => window.removeEventListener('pointerdown', tryStartSoundtrack, true)
  }, [autoPlay, isOwner, renderFailed])

  useEffect(() => {
    if (isOwner) return
    clearVideoTimeouts()
    videoRef.current?.pause()
    pauseCreditsSoundtrack()
  }, [clearVideoTimeouts, isOwner])

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        const video = videoRef.current
        resumeAfterForegroundRef.current = Boolean(video && !video.paused && !video.ended)
        video?.pause()
        pauseCreditsSoundtrack()
        setIsPlaying(false)
        setIsForeground(false)
        return
      }

      setIsForeground(true)
      const shouldResumeVideo = resumeAfterForegroundRef.current
      resumeAfterForegroundRef.current = false
      if (!isOwner || isExiting) return
      if (renderFailed || !useVideo) {
        syncCreditsSoundtrackToTime(elapsedRef.current, true)
      } else if (shouldResumeVideo || autoPlay) {
        startVisualPlayback()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [autoPlay, isExiting, isOwner, useVideo, renderFailed, startVisualPlayback])

  useEffect(
    () => () => {
      clearVideoTimeouts()
      if (exitTimeoutRef.current != null) window.clearTimeout(exitTimeoutRef.current)
      stopCreditsSoundtrack()
    },
    [clearVideoTimeouts]
  )

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onExit()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onExit])

  const handlePlay = useCallback(() => {
    if (!isOwner || !useVideo || exitStartedRef.current) {
      videoRef.current?.pause()
      return
    }
    setIsPlaying(true)
    const elapsed = videoRef.current?.currentTime ?? 0
    // The Home button starts the soundtrack inside its click gesture. When the
    // visual then emits `play`, preserve that valid request instead of pausing
    // and restarting it from this later, potentially non-gesture event.
    if (isCreditsSoundtrackPlaying()) {
      syncCreditsSoundtrackToTime(elapsed, true)
      return
    }
    void startCreditsSoundtrackFromGesture(elapsed).catch((error) => {
      // A direct URL may not carry a user gesture. The silent video still starts immediately.
      console.warn('[Credits] Soundtrack playback was blocked.', error)
    })
  }, [isOwner, useVideo])

  const handleVideoReady = useCallback(() => {
    if (!useVideo || exitStartedRef.current) return
    // Some embedded mobile browsers expose the first decoded frame before
    // they emit canplay. Reveal it as soon as loadeddata arrives too.
    if (videoReadyTimeoutRef.current != null) {
      window.clearTimeout(videoReadyTimeoutRef.current)
      videoReadyTimeoutRef.current = null
    }
    setVideoReady(true)
  }, [useVideo])

  const handleVideoPlaying = useCallback(() => {
    if (!isOwner || !useVideo || exitStartedRef.current) {
      videoRef.current?.pause()
      return
    }
    if (videoStallTimeoutRef.current != null) {
      window.clearTimeout(videoStallTimeoutRef.current)
      videoStallTimeoutRef.current = null
    }
    videoHasPlayedRef.current = true
    handleVideoReady()
    setIsPlaying(true)
    // Mobile video commonly emits `waiting` once immediately after starting.
    // That pauses the soundtrack to keep it aligned. Resume the soundtrack
    // when the video resumes instead of leaving the rest of Credits silent.
    syncCreditsSoundtrackToTime(videoRef.current?.currentTime ?? 0, true)
  }, [handleVideoReady, isOwner, useVideo])

  const handleVideoWaiting = useCallback(() => {
    syncCreditsSoundtrackToTime(videoRef.current?.currentTime ?? 0, false)
    if (videoStallTimeoutRef.current != null) {
      window.clearTimeout(videoStallTimeoutRef.current)
    }
    videoStallTimeoutRef.current = window.setTimeout(
      fallbackToStaticScene,
      videoHasPlayedRef.current ? VIDEO_STALL_TIMEOUT_MS : VIDEO_READY_TIMEOUT_MS
    )
  }, [fallbackToStaticScene])

  const handleRenderFailure = useCallback(() => {
    console.warn('[Credits] Pre-rendered background unavailable. Using city-lights fallback.')
    fallbackToStaticScene()
  }, [fallbackToStaticScene])

  return (
    <div
      className={`credits-container${onComplete ? '' : ' credits-container--standalone'}${wideFrame ? ' credits-container--wide' : ''}${landscape ? ' credits-container--landscape' : ''}${isExiting ? ' is-exiting' : ''}`}
      data-presentation-root="credits"
      hidden={!isOwner}
      style={isOwner ? undefined : { display: 'none' }}
    >
      <div ref={stageRef} className="credits-stage" aria-label="Credits cinematic">
        <div
          className="credits-media"
          data-content-source={contentState.source}
          data-cinematic-renderer="prerendered-video"
          data-credits-cut={cut ?? undefined}
          data-video-ready={videoReady && useVideo ? 'true' : 'false'}
        >
          {renderFailed && (
            <CreditsFallback posterUrl={resolveCinematicMediaUrl(asset.posterPath)} />
          )}
          {!renderFailed && (
            <CinematicVideo
              ref={videoRef}
              asset={asset}
              prepare={autoPlay && isOwner && !renderFailed && useVideo && videoSourceAvailable}
              sourceUrl={hostedVideoUrl}
              className="credits-video is-ready"
              aria-hidden="true"
              data-testid="credits-background-video"
              autoPlay={autoPlay}
              onLoadedData={handleVideoReady}
              onCanPlay={handleVideoReady}
              onEmptied={() => {
                setIsPlaying(false)
                setVideoReady(false)
              }}
              onPlay={handlePlay}
              onPlaying={handleVideoPlaying}
              onPause={() => {
                if (videoStallTimeoutRef.current != null) {
                  window.clearTimeout(videoStallTimeoutRef.current)
                  videoStallTimeoutRef.current = null
                }
                setIsPlaying(false)
                syncCreditsSoundtrackToTime(videoRef.current?.currentTime ?? 0, false)
              }}
              onWaiting={handleVideoWaiting}
              onSeeked={() =>
                syncCreditsSoundtrackToTime(
                  videoRef.current?.currentTime ?? 0,
                  isCreditsSoundtrackPlaying()
                )
              }
              onEnded={() => onExit(true)}
              onError={handleRenderFailure}
            />
          )}
          <div className="credits-overlay-track">
            <CreditsTimeline
              videoRef={videoRef}
              elapsedRef={elapsedRef}
              running={
                autoPlay && isOwner && isForeground && !isExiting && (renderFailed || isPlaying)
              }
              playing={isPlaying}
              fallback={renderFailed || !useVideo}
              credits={creditCards}
              onEnd={onExit}
            />
          </div>
        </div>
      </div>

      <button
        type="button"
        className="credits-exit"
        onClick={() => onExit()}
        aria-label="Skip credits"
      >
        <span>Skip</span>
        <span aria-hidden="true">×</span>
      </button>

      <div
        className={`credits-end-guard${isExiting ? ' is-visible' : ''}`}
        data-testid="credits-end-guard"
        aria-hidden="true"
      />
    </div>
  )
}
