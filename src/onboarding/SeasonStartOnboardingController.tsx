import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  addTvEvent,
  advance,
  consumeBroadcastEvent,
  removeTvEvent,
  setOpeningGuideStep,
} from '../store/gameSlice'
import { useAppDispatch, useAppSelector } from '../store/hooks'
import {
  isLegacySeasonWelcomeEvent,
  isServiceConfigurationEvent,
} from '../services/activityService'
import {
  closeIncomingInbox,
  selectIncomingInboxOpen,
  selectSocialPanelOpen,
} from '../social/socialSlice'
import { queueHouseWelcomePact } from '../social/houseWelcomePact'
import { persistCurrentRunSnapshot } from '../store/store'
import type { OpeningGuideStep } from '../features/houseWelcome'
import { useI18n } from '../i18n/I18nContext'
import SeasonTutorialTour, { type TutorialStep } from './SeasonTutorialTour'
import { selectCurrentQueuedBroadcast } from './seasonOnboardingQueue'
import { hasHandledSeasonTutorial, markSeasonTutorialHandled } from './seasonTutorialPreference'
import {
  isTutorialGuidePending,
  markTutorialGuideHandled,
  subscribeTutorialPreferenceChanges,
} from './tutorialGuidePreference'
import { seasonOpeningGuideCopy } from './seasonOpeningGuideCopy'
import './SeasonStartOnboardingController.css'
import './SeasonOpeningCinematic.css'

const DAY_ONE_START_TEMPLATE_ID = 'week.day-start'

export default function SeasonStartOnboardingController() {
  const dispatch = useAppDispatch()
  const gameId = useAppSelector((state) => state.game.gameId)
  const season = useAppSelector((state) => state.game.season)
  const week = useAppSelector((state) => state.game.week)
  const phase = useAppSelector((state) => state.game.phase)
  const mode = useAppSelector((state) => state.game.mode)
  const welcome = useAppSelector((state) => state.game.houseWelcome)
  const players = useAppSelector((state) => state.game.players)
  const tvFeed = useAppSelector((state) => state.game.tvFeed)
  const broadcastQueue = useAppSelector((state) => state.game.broadcastQueue ?? [])
  const activeProfileId = useAppSelector((state) => state.profiles.activeProfileId)
  const isGuest = useAppSelector((state) => state.profiles.isGuest)
  const incomingOpen = useAppSelector(selectIncomingInboxOpen)
  const socialOpen = useAppSelector(selectSocialPanelOpen)
  const { language } = useI18n()
  const copy =
    seasonOpeningGuideCopy[language === 'bg-BG' ? 'bg' : language === 'fr-FR' ? 'fr' : 'en']
  const [gameScreenMounted, setGameScreenMounted] = useState(false)
  const [tutorialHandled, setTutorialHandled] = useState(
    () =>
      !isTutorialGuidePending(activeProfileId, isGuest, 'game') ||
      hasHandledSeasonTutorial(activeProfileId, isGuest, gameId)
  )
  const [localStep, setLocalStep] = useState<OpeningGuideStep>('play')
  const [replayRequested, setReplayRequested] = useState(false)
  const [handoffToFirstCompetition, setHandoffToFirstCompetition] = useState(false)
  const lastPending = useRef(isTutorialGuidePending(activeProfileId, isGuest, 'game'))
  const guideStep = welcome?.guideStep ?? localStep
  // The saved opening handoff belongs to this run. An older profile preference
  // or session receipt cannot consume its still-unfinished steps.
  const guidePending =
    (welcome?.version === 2 &&
      welcome.guideStep !== undefined &&
      welcome.guideStep !== 'complete') ||
    !tutorialHandled
  const cinematicActive = Boolean(welcome && welcome.beat !== 'done' && phase === 'season_start')
  const eligibleSeasonStart =
    gameScreenMounted &&
    phase === 'season_start' &&
    week === 1 &&
    mode !== 'survival' &&
    !cinematicActive
  const guideActive =
    gameScreenMounted &&
    mode !== 'survival' &&
    !cinematicActive &&
    guidePending &&
    guideStep !== 'complete' &&
    (eligibleSeasonStart || (week === 1 && phase === 'week_start') || replayRequested)
  const queuedEvent = useMemo(
    () => selectCurrentQueuedBroadcast(broadcastQueue, tvFeed, phase, week),
    [broadcastQueue, tvFeed, phase, week]
  )
  const welcomeExists = tvFeed.some(
    (event) => event.meta?.seasonOnboardingWelcome === true && event.meta?.week === 1
  )
  const flavorExists = tvFeed.some(
    (event) => event.meta?.seasonOnboardingFlavor === true && event.meta?.week === 1
  )
  const dayOneStartBroadcastSeen = tvFeed.some(
    (event) =>
      event.meta?.broadcastTemplateId === DAY_ONE_START_TEMPLATE_ID &&
      event.meta?.week === 1 &&
      event.meta?.phase === 'week_start'
  )
  const legacyWelcomeEvent = tvFeed.find(isLegacySeasonWelcomeEvent)
  const partner = welcome ? players.find((player) => player.id === welcome.guestIds[0]) : undefined
  const hasOpeningOffer = Boolean(welcome?.pactRequestId && !welcome.pactAnswer)

  const setStep = useCallback(
    (step: OpeningGuideStep) => {
      setLocalStep(step)
      if (welcome?.guideStep) {
        dispatch(setOpeningGuideStep({ gameId, step }))
        persistCurrentRunSnapshot()
      }
    },
    [dispatch, gameId, welcome?.guideStep]
  )

  useEffect(() => {
    const update = () => setGameScreenMounted(Boolean(document.querySelector('.tv-zone__viewport')))
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    // External profile/season changes and a recovered opening create a fresh guide session.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTutorialHandled(
      !isTutorialGuidePending(activeProfileId, isGuest, 'game') ||
        hasHandledSeasonTutorial(activeProfileId, isGuest, gameId)
    )
    setLocalStep('play')
    setReplayRequested(false)
    setHandoffToFirstCompetition(false)
    lastPending.current = isTutorialGuidePending(activeProfileId, isGuest, 'game')
  }, [activeProfileId, gameId, isGuest, welcome?.version])

  useEffect(
    () =>
      subscribeTutorialPreferenceChanges(() => {
        const pending = isTutorialGuidePending(activeProfileId, isGuest, 'game')
        if (pending && !lastPending.current) {
          setTutorialHandled(false)
          setReplayRequested(true)
          setStep('play')
        } else if (!pending) setTutorialHandled(true)
        lastPending.current = pending
      }),
    [activeProfileId, isGuest, setStep]
  )

  useLayoutEffect(() => {
    if (legacyWelcomeEvent) {
      dispatch(removeTvEvent(legacyWelcomeEvent.id))
      return
    }
    if (
      queuedEvent &&
      isServiceConfigurationEvent(queuedEvent) &&
      queuedEvent.meta?.forceOnTv !== true
    )
      dispatch(consumeBroadcastEvent(queuedEvent.id))
  }, [dispatch, legacyWelcomeEvent, queuedEvent])

  useEffect(() => {
    if (!eligibleSeasonStart) return
    document.body.classList.add('body--season-tv-wake')
    const timer = window.setTimeout(
      () => document.body.classList.remove('body--season-tv-wake'),
      1150
    )
    return () => {
      window.clearTimeout(timer)
      document.body.classList.remove('body--season-tv-wake')
    }
  }, [eligibleSeasonStart, gameId])

  useEffect(() => {
    document.body.classList.toggle(
      'body--season-opening-welcome',
      queuedEvent?.meta?.seasonOnboardingWelcome === true
    )
    return () => document.body.classList.remove('body--season-opening-welcome')
  }, [queuedEvent])

  const addOpeningWelcome = useCallback(() => {
    if (welcomeExists || phase !== 'season_start' || week !== 1 || mode === 'survival') return
    dispatch(
      addTvEvent({
        text: `👁️ Welcome to The Big Eye. Season ${season} begins now. 🎬`,
        type: 'game',
        source: 'system',
        channels: ['tv', 'mainLog'],
        meta: {
          phase: 'season_start',
          week: 1,
          broadcastTemplateId: 'season.onboarding-welcome',
          broadcastLevel: 'minor',
          forceOnTv: true,
          seasonOnboardingWelcome: true,
        },
      })
    )
  }, [dispatch, mode, phase, season, week, welcomeExists])
  const addOpeningFlavor = useCallback(() => {
    if (flavorExists || phase !== 'season_start' || week !== 1 || mode === 'survival') return
    dispatch(
      addTvEvent({
        text: 'Everyone has settled into the hub. It’s time to get to know the players. ✨',
        type: 'game',
        source: 'system',
        channels: ['tv', 'mainLog'],
        meta: {
          phase: 'season_start',
          week: 1,
          broadcastTemplateId: 'season.onboarding-flavor',
          broadcastLevel: 'minor',
          forceOnTv: true,
          seasonOnboardingFlavor: true,
        },
      })
    )
  }, [dispatch, flavorExists, mode, phase, week])

  useEffect(() => {
    if (!eligibleSeasonStart || welcomeExists) return
    const timer = window.setTimeout(addOpeningWelcome, 0)
    return () => window.clearTimeout(timer)
  }, [eligibleSeasonStart, welcomeExists, addOpeningWelcome])
  useEffect(() => {
    if (eligibleSeasonStart && welcomeExists && !flavorExists && !queuedEvent) addOpeningFlavor()
  }, [eligibleSeasonStart, welcomeExists, flavorExists, queuedEvent, addOpeningFlavor])

  const beginDayOne = useCallback(() => {
    if (replayRequested) {
      setStep('incoming')
      return
    }
    if (queuedEvent?.meta?.seasonOnboardingFlavor || queuedEvent?.meta?.seasonOnboardingWelcome)
      dispatch(consumeBroadcastEvent(queuedEvent.id))
    setStep('day1')
    if (phase === 'season_start') dispatch(advance())
    else setStep('incoming')
  }, [dispatch, phase, queuedEvent, replayRequested, setStep])

  const finishOnboarding = useCallback(() => {
    setStep('complete')
    markSeasonTutorialHandled(activeProfileId, isGuest, gameId)
    markTutorialGuideHandled(activeProfileId, isGuest, 'game')
    setTutorialHandled(true)
    setReplayRequested(false)
    if (!replayRequested && week === 1 && (phase === 'season_start' || phase === 'week_start')) {
      setHandoffToFirstCompetition(true)
      if (phase === 'season_start') {
        if (queuedEvent?.meta?.seasonOnboardingFlavor || queuedEvent?.meta?.seasonOnboardingWelcome)
          dispatch(consumeBroadcastEvent(queuedEvent.id))
        dispatch(advance())
      }
    }
  }, [
    activeProfileId,
    dispatch,
    gameId,
    isGuest,
    phase,
    queuedEvent,
    replayRequested,
    setStep,
    week,
  ])

  useEffect(() => {
    if (week !== 1 || phase !== 'week_start' || !dayOneStartBroadcastSeen || queuedEvent) return
    if (guideStep === 'day1' && guidePending) {
      dispatch(queueHouseWelcomePact(gameId))
      // The persisted Day 1 acknowledgement owns this local guide handoff.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStep('incoming')
    } else if (handoffToFirstCompetition && !socialOpen) {
      dispatch(queueHouseWelcomePact(gameId))
      setHandoffToFirstCompetition(false)
      dispatch(advance())
    }
  }, [
    dayOneStartBroadcastSeen,
    dispatch,
    gameId,
    guidePending,
    guideStep,
    handoffToFirstCompetition,
    phase,
    queuedEvent,
    setStep,
    socialOpen,
    week,
  ])

  useEffect(() => {
    if (
      welcome?.beat === 'done' &&
      welcome.guideStep === 'incoming' &&
      !welcome.pactAnswer &&
      phase !== 'season_start' &&
      week === 1
    )
      dispatch(queueHouseWelcomePact(gameId))
  }, [
    dispatch,
    gameId,
    phase,
    week,
    welcome?.beat,
    welcome?.guideStep,
    welcome?.pactAnswer,
    welcome?.pactRequestId,
  ])

  useEffect(() => {
    if (!eligibleSeasonStart && !guideActive) return
    const handlePlay = (event: Event) => {
      if (guideActive) {
        event.preventDefault()
        if (guideStep === 'play') {
          // Critical expansion announcements retain their own required presentation.
          if (
            queuedEvent &&
            queuedEvent.meta?.seasonOnboardingWelcome !== true &&
            queuedEvent.meta?.seasonOnboardingFlavor !== true
          )
            return
          if (queuedEvent) dispatch(consumeBroadcastEvent(queuedEvent.id))
          addOpeningFlavor()
          setStep('tv')
        }
        return
      }
      if (queuedEvent?.meta?.seasonOnboardingFlavor === true) {
        event.preventDefault()
        dispatch(consumeBroadcastEvent(queuedEvent.id))
        finishOnboarding()
        return
      }
      if (queuedEvent) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      if (!welcomeExists) addOpeningWelcome()
      else if (!flavorExists) addOpeningFlavor()
      else finishOnboarding()
    }
    window.addEventListener('ui:playPressed', handlePlay, { capture: true })
    return () => window.removeEventListener('ui:playPressed', handlePlay, { capture: true })
  }, [
    addOpeningFlavor,
    addOpeningWelcome,
    dispatch,
    eligibleSeasonStart,
    finishOnboarding,
    flavorExists,
    guideActive,
    guideStep,
    queuedEvent,
    setStep,
    welcomeExists,
  ])

  useEffect(() => {
    const completeSocial = () => {
      if (guideActive && guideStep === 'social') finishOnboarding()
    }
    window.addEventListener('season-opening:social-complete', completeSocial)
    return () => window.removeEventListener('season-opening:social-complete', completeSocial)
  }, [finishOnboarding, guideActive, guideStep])

  // A resolved Incoming offer changes the persisted step in the same transaction.
  // Later-season tours have no scripted Lia offer and explain the actual Inbox instead.
  const step = useMemo<TutorialStep | null>(() => {
    const common = { padding: 3, shape: 'rounded' as const, waitForTarget: true }
    if (guideStep === 'play')
      return {
        ...common,
        id: 'opening-play',
        title: copy.play,
        body: copy.playBody,
        selector: '[data-onboarding-target="play"]',
        shape: 'circle',
        requiredActionLabel: copy.tapPlay,
      }
    if (guideStep === 'tv')
      return {
        ...common,
        id: 'opening-tv',
        title: copy.tv,
        body: copy.tvBody,
        selector: '.tv-zone__viewport',
        shape: 'panel',
      }
    if (guideStep === 'log')
      return {
        ...common,
        id: 'opening-log',
        title: copy.log,
        body: copy.logBody,
        selector: '[data-onboarding-target="game-log"]',
      }
    if (guideStep === 'incoming' && !incomingOpen)
      return {
        ...common,
        id: 'opening-incoming',
        title: copy.incoming,
        body:
          hasOpeningOffer && partner
            ? copy.incomingBody.replace('{name}', partner.name)
            : copy.incomingGeneric,
        selector: '.game-control-dock__icon.requests, button[aria-label^="Incoming requests"]',
        shape: 'circle',
        requiredActionLabel: copy.tapIncoming,
      }
    if (guideStep === 'incoming' && incomingOpen && !hasOpeningOffer)
      return {
        ...common,
        id: 'opening-inbox',
        title: copy.inbox,
        body: copy.inboxBody,
        selector: '.inbox-panel',
        shape: 'panel',
      }
    if (guideStep === 'social' && !socialOpen)
      return {
        ...common,
        id: 'opening-social',
        title: copy.social,
        body: welcome?.pactAnswer ? copy.socialBody : copy.socialGeneric,
        selector: '.game-control-dock__icon.social, button[aria-label^="Social"]',
        shape: 'circle',
        requiredActionLabel: copy.tapSocial,
      }
    return null
  }, [copy, guideStep, hasOpeningOffer, incomingOpen, partner, socialOpen, welcome?.pactAnswer])

  useEffect(() => {
    if (!guideActive || guideStep !== 'social') return
    document.body.dataset.seasonSocialGuide = 'true'
    return () => {
      delete document.body.dataset.seasonSocialGuide
    }
  }, [guideActive, guideStep])

  const nextGuideStep = () => {
    if (guideStep === 'tv') setStep('log')
    else if (guideStep === 'log') beginDayOne()
    else if (guideStep === 'incoming' && incomingOpen) {
      dispatch(closeIncomingInbox())
      setStep('social')
    }
  }
  return guideActive && step ? (
    <SeasonTutorialTour
      key={step.id}
      showPublicStep={false}
      steps={[step]}
      completeLabel={copy.next}
      onComplete={nextGuideStep}
      onSkip={finishOnboarding}
    />
  ) : null
}
