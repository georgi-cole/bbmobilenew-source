import type { Ref } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { setHouseMenuAudioEffect } from '../../services/sound/audioRouteOwnership'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import AllPowerFauxTvEffect from './AllPowerFauxTvEffect'
import './GameControlDock.css'

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

function assetUrl(file: string): string {
  return `${BASE}/assets/clean_glassy_dock/${file}`
}

function navAssetUrl(file: string): string {
  return `${BASE}/assets/updated_nav_fab_bar/${file}`
}

function useNotificationLed(
  value: number | undefined,
  options: { showInitially?: boolean; notifyOnAnyChange?: boolean } = {}
) {
  const currentValue = value ?? 0
  const { showInitially = false, notifyOnAnyChange = false } = options
  const [active, setActive] = useState(showInitially && currentValue > 0)
  const previousValueRef = useRef(currentValue)

  useEffect(() => {
    const previousValue = previousValueRef.current
    previousValueRef.current = currentValue
    const hasNewNotification = notifyOnAnyChange
      ? currentValue !== previousValue
      : currentValue > previousValue
    if (!hasNewNotification) return undefined

    const reveal = window.setTimeout(() => setActive(true), 0)
    return () => window.clearTimeout(reveal)
  }, [currentValue, notifyOnAnyChange])

  return [active, () => setActive(false)] as const
}

function GuestSaveSpotlightOverlay({ target }: { target: 'more' | 'profile' }) {
  const shadeRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = document.querySelector<HTMLElement>(`[data-guest-save-step="${target}"]`)
    const shade = shadeRef.current
    if (!element || !shade) return undefined

    const rect = element.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const radius = Math.max(rect.width, rect.height) / 2 + 10
    shade.style.setProperty('--guest-save-x', `${centerX}px`)
    shade.style.setProperty('--guest-save-y', `${centerY}px`)
    shade.style.setProperty('--guest-save-clear-radius', `${radius}px`)
    shade.style.setProperty('--guest-save-feather-radius', `${radius + 22}px`)

    return undefined
  }, [target])

  return createPortal(
    <div className="guest-save-spotlight" aria-hidden="true" data-testid="guest-save-spotlight">
      <div className="guest-save-spotlight__shade" ref={shadeRef} />
    </div>,
    document.body
  )
}

export interface GameControlDockProps {
  /** Replace the side modules with two actions for a presentation surface. */
  presentationActions?: {
    left: { label: string; onClick: () => void; disabled?: boolean }
    right: { label: string; onClick: () => void; disabled?: boolean }
  }
  /** Ref to the dock shell for responsive placement within the game screen. */
  dockRef?: Ref<HTMLDivElement>
  onChatClick?: () => void
  onIncomingRequestsClick?: () => void
  onPrimaryActionClick?: () => void
  onPublicMeterClick?: () => void
  onToolClick?: () => void
  onHomeClick?: () => void
  onMoreClick?: (
    destination: 'settings' | 'profile' | 'rules' | 'leaderboard' | 'store' | 'feedback'
  ) => void
  disabled?: boolean
  primaryDisabled?: boolean
  socialDisabled?: boolean
  incomingRequestsDisabled?: boolean
  incomingDecisionRequired?: boolean
  incomingIconRef?: Ref<HTMLButtonElement>
  socialCueHost?: HTMLDivElement | null
  socialCue?: {
    kind: 'social' | 'incoming'
    label: string
    flash: boolean
    onClick: () => void
  }
  publicMeterDisabled?: boolean
  chatBadgeCount?: number
  showChatBadgeZero?: boolean
  /** Ref for guiding a spotlight to the Social navigation icon. */
  socialIconRef?: Ref<HTMLButtonElement>
  /** Extra class name for the flash animation on chat node */
  chatFlash?: boolean
  /** Badge count for the incoming requests node */
  incomingRequestsBadgeCount?: number
  /** Badge count for the public meter node */
  publicMeterBadgeCount?: number
  /** Guide a guest from the Day 1 reminder to profile creation. */
  guestSaveInviteActive?: boolean
  /** Whether the center button should pulse */
  primaryPulse?: boolean
  /** Count of actionable Confessional alerts shown in the Turkish blue badge */
  confessionalBadgeCount?: number
  /** Whether the Confessional icon/badge should play its alert animation */
  confessionalFlash?: boolean
  /** Alternates to force the Confessional flash animation to restart */
  confessionalFlashTick?: number
  /** Keeps the Confessional icon/badge pulsing until the player opens it */
  confessionalPersistentFlash?: boolean
  /** Marks an optional, limited-time Tribunal stream with a silver beacon. */
  confessionalSpecialStream?: boolean
  /** Ref to the visible Confessional icon for guided overlays/tutorials */
  confessionalIconRef?: Ref<HTMLImageElement>
  confessionalDisabled?: boolean
  elevatedDuringOverlay?: boolean
  /** Disable dock navigation while a full-screen announcement owns the screen. */
  navigationDisabled?: boolean
  primaryLabel?: string
}

export default function GameControlDock({
  presentationActions,
  dockRef,
  onChatClick,
  onIncomingRequestsClick,
  onPrimaryActionClick,
  onPublicMeterClick,
  onToolClick,
  onHomeClick,
  onMoreClick,
  disabled = false,
  primaryDisabled = false,
  socialDisabled = false,
  incomingRequestsDisabled = false,
  incomingDecisionRequired = false,
  incomingIconRef,
  socialCueHost,
  socialCue,
  publicMeterDisabled = false,
  chatBadgeCount,
  showChatBadgeZero = false,
  socialIconRef,
  chatFlash = false,
  incomingRequestsBadgeCount,
  publicMeterBadgeCount,
  guestSaveInviteActive = false,
  primaryPulse = false,
  confessionalBadgeCount,
  confessionalFlash = false,
  confessionalFlashTick = 0,
  confessionalPersistentFlash = false,
  confessionalSpecialStream = false,
  confessionalIconRef,
  confessionalDisabled = false,
  elevatedDuringOverlay = false,
  navigationDisabled = false,
  primaryLabel = 'Advance to next phase',
}: GameControlDockProps) {
  const dispatch = useAppDispatch()
  const [moreOpen, setMoreOpen] = useState(false)
  const weekendActive = useAppSelector((state) => state.game.weekendInterlude?.active === true)
  const votePresentationLocked = useAppSelector(
    (state) =>
      !state.game.weekendInterlude?.active &&
      ((Boolean(state.game.voteResults) && !state.game.awaitingTieBreak) ||
        Boolean(state.game.evictionOverlayPlayerId))
  )
  // During the ordinary Vox audience-vote window, Play is the one intentional
  // action: it starts the count/reveal. Lock navigation and side modules so the
  // player cannot leave/remount the game while that ceremony is pending.
  const voxAudienceVoteLocked = useAppSelector(
    (state) =>
      !state.game.weekendInterlude?.active &&
      state.game.voxPopuli?.awaitingPublicVote === true &&
      state.game.voxPopuli.publicVoteContext === 'eviction'
  )
  const presentationLocksDock =
    (disabled && !weekendActive) || votePresentationLocked || navigationDisabled
  const requestsDockDisabled =
    (disabled && !weekendActive) ||
    votePresentationLocked ||
    ((navigationDisabled || voxAudienceVoteLocked) && !incomingDecisionRequired)
  const dockDisabled = presentationLocksDock || voxAudienceVoteLocked
  const showSocialCue =
    socialCueHost &&
    socialCue &&
    (socialCue.kind === 'incoming'
      ? !requestsDockDisabled && !incomingRequestsDisabled
      : !dockDisabled && !socialDisabled)
  const spotlightSocial = showSocialCue && socialCue.kind === 'social'
  const spotlightIncoming = showSocialCue && socialCue.kind === 'incoming'
  // The Vox lock deliberately does NOT disable the central Play control.
  const effectivePrimaryDisabled = primaryDisabled || votePresentationLocked
  const [socialLedActive, acknowledgeSocialLed] = useNotificationLed(chatBadgeCount, {
    notifyOnAnyChange: true,
  })
  const [requestsLedActive, acknowledgeRequestsLed] = useNotificationLed(
    incomingRequestsBadgeCount,
    { showInitially: true }
  )
  const [publicLedActive, acknowledgePublicLed] = useNotificationLed(publicMeterBadgeCount, {
    showInitially: true,
  })
  const [confessionalLedActive, acknowledgeConfessionalLed] = useNotificationLed(
    confessionalBadgeCount,
    { showInitially: true }
  )
  const moreButtonRef = useRef<HTMLButtonElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  // Query version keeps the refreshed public SVG from being served out of a
  // browser cache while retaining one shared source asset in production.
  const shellSrc = `${assetUrl('fab_shell_clean.svg')}?v=precision-glass-8`
  const playSrc = `${assetUrl('fab_center_play_clean.svg')}?v=precision-glass-7`
  const socialUnavailableClass = socialDisabled ? ' dock-hit-area--unavailable' : ''
  const requestsUnavailableClass = incomingRequestsDisabled ? ' dock-hit-area--unavailable' : ''
  const publicUnavailableClass = publicMeterDisabled ? ' dock-hit-area--unavailable' : ''

  useEffect(() => {
    const openMoreMenu = () => setMoreOpen(true)
    const closeMoreMenu = () => setMoreOpen(false)
    window.addEventListener('season-tutorial:open-more-menu', openMoreMenu)
    window.addEventListener('season-tutorial:close-more-menu', closeMoreMenu)
    return () => {
      window.removeEventListener('season-tutorial:open-more-menu', openMoreMenu)
      window.removeEventListener('season-tutorial:close-more-menu', closeMoreMenu)
    }
  }, [])

  useEffect(() => {
    if (!votePresentationLocked && !voxAudienceVoteLocked) return undefined
    const close = window.setTimeout(() => setMoreOpen(false), 0)
    return () => window.clearTimeout(close)
  }, [votePresentationLocked, voxAudienceVoteLocked])

  useEffect(() => {
    if (!moreOpen) {
      setHouseMenuAudioEffect(false)
      return undefined
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (moreButtonRef.current?.contains(target) || moreMenuRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('.season-tutorial')) return
      setMoreOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    document.addEventListener('pointerdown', closeOnOutsidePointer, true)
    return () => {
      window.removeEventListener('keydown', closeOnEscape)
      document.removeEventListener('pointerdown', closeOnOutsidePointer, true)
      setHouseMenuAudioEffect(false)
    }
  }, [moreOpen])

  const handlePrimaryAction = () => {
    if (voxAudienceVoteLocked) {
      // Authorize exactly this Play press to resolve the pending audience vote.
      // The presentation middleware rejects the legacy 5-second auto-resolution
      // path, so only an explicit user Play can start the count/reveal.
      dispatch({ type: 'presentation/authorizeVoxAudienceVoteResolution' })
    }
    onPrimaryActionClick?.()
  }

  const dockShell = (
    <img
      className="game-control-dock__shell fab-shell"
      src={shellSrc}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )

  if (presentationActions) {
    return (
      <nav className="game-control-dock-navigation" aria-label="Main navigation">
        <div
          ref={dockRef}
          className="game-control-dock fab-clean"
          role="toolbar"
          aria-label="Game actions"
        >
          {dockShell}
          <button
            type="button"
            className="game-control-dock__presentation-action game-control-dock__presentation-action--left"
            disabled={presentationActions.left.disabled}
            onClick={presentationActions.left.onClick}
          >
            {presentationActions.left.label}
          </button>
          <img
            className={`game-control-dock__play fab-play${primaryDisabled ? ' game-control-dock__play--disabled' : ''}`}
            src={playSrc}
            alt=""
            aria-hidden="true"
            draggable={false}
          />
          <span className="game-control-dock__play-face" data-onboarding-target="play" />
          <button
            type="button"
            className="dock-hit-area hit-play dock-hit-area--play"
            data-press-feedback-target=".fab-play"
            data-press-feedback="accent"
            aria-label={primaryLabel}
            disabled={primaryDisabled}
            onClick={onPrimaryActionClick}
          />
          <button
            type="button"
            className="game-control-dock__presentation-action game-control-dock__presentation-action--right"
            disabled={presentationActions.right.disabled}
            onClick={presentationActions.right.onClick}
          >
            {presentationActions.right.label}
          </button>
        </div>
      </nav>
    )
  }

  const navigation = (
    <nav className="game-control-dock-navigation" aria-label="Main navigation">
      <div
        ref={dockRef}
        className={`game-control-dock fab-clean${elevatedDuringOverlay ? ' game-control-dock--finale-overlay' : ''}`}
        role="toolbar"
        aria-label="Game actions"
      >
        {showSocialCue &&
          createPortal(
            <button className="tv-zone__social-cue" type="button" onClick={socialCue.onClick}>
              {socialCue.label} <span aria-hidden="true">›</span>
            </button>,
            socialCueHost
          )}
        {dockShell}
        <img
          className="game-control-dock__icon fab-icon home"
          src={navAssetUrl('home_approved_final.svg')}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <img
          className={`game-control-dock__play fab-play${primaryPulse ? ' game-control-dock__play--pulse' : ''}${effectivePrimaryDisabled ? ' game-control-dock__play--disabled' : ''}`}
          src={playSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <span className="game-control-dock__play-face" data-onboarding-target="play" />
        <img
          className={`game-control-dock__icon fab-icon social${chatFlash ? ' game-control-dock__icon--flash' : ''}${socialDisabled ? ' game-control-dock__icon--unavailable' : ''}`}
          src={assetUrl('fab_icon_social_clean.svg')}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <img
          className={`game-control-dock__icon fab-icon requests${incomingRequestsDisabled ? ' game-control-dock__icon--unavailable' : ''}`}
          src={assetUrl('fab_icon_inbox_clean.svg')}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <img
          className={`game-control-dock__icon fab-icon stats${publicMeterDisabled ? ' game-control-dock__icon--unavailable' : ''}`}
          src={assetUrl('fab_icon_stats_clean.svg')}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <img
          className={`game-control-dock__icon fab-icon confessional${confessionalDisabled ? ' game-control-dock__icon--disabled' : ''}${confessionalFlash ? ` game-control-dock__icon--confessional-flash game-control-dock__icon--confessional-flash-${confessionalFlashTick % 2}` : ''}${confessionalPersistentFlash ? ' game-control-dock__icon--confessional-persistent' : ''}${confessionalSpecialStream ? ' game-control-dock__icon--confessional-special' : ''}`}
          src={assetUrl('fab_icon_confessional_clean.svg')}
          alt=""
          aria-hidden="true"
          draggable={false}
          ref={confessionalIconRef}
        />
        <span className="fab-more-glyph" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>

        <button
          className="dock-hit-area hit-home dock-hit-area--home"
          data-press-feedback-target=".fab-icon.home"
          type="button"
          aria-label="Home"
          disabled={dockDisabled}
          onClick={dockDisabled ? undefined : onHomeClick}
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            Home
          </span>
        </button>
        <button
          className={`dock-hit-area hit-social dock-hit-area--social${chatFlash ? ' dock-hit-area--flash dock-node--flash' : ''}${spotlightSocial && socialCue.flash ? ' dock-hit-area--social-spotlight' : ''}${socialUnavailableClass}`}
          data-press-feedback-target=".fab-icon.social"
          ref={socialIconRef}
          type="button"
          aria-label={`Social${
            chatBadgeCount != null && (chatBadgeCount > 0 || showChatBadgeZero)
              ? ` (${chatBadgeCount})`
              : ''
          }`}
          aria-disabled={socialDisabled || dockDisabled}
          disabled={dockDisabled}
          onClick={
            dockDisabled
              ? undefined
              : () => {
                  if (!socialDisabled) acknowledgeSocialLed()
                  if (spotlightSocial) socialCue.onClick()
                  else onChatClick?.()
                }
          }
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            Social
          </span>
          {socialLedActive && !socialDisabled && (
            <span className="dock-hit-area__notification-led" aria-hidden="true" />
          )}
          {chatBadgeCount != null &&
            (chatBadgeCount > 0 || showChatBadgeZero) &&
            !socialDisabled && (
              <span className="dock-hit-area__badge" aria-hidden="true">
                {chatBadgeCount > 99 ? '99+' : chatBadgeCount}
              </span>
            )}
        </button>
        <button
          className={`dock-hit-area hit-requests dock-hit-area--requests${incomingDecisionRequired ? ' dock-hit-area--decision-required' : ''}${spotlightIncoming && socialCue.flash ? ' dock-hit-area--social-spotlight' : ''}${requestsUnavailableClass}`}
          data-press-feedback-target=".fab-icon.requests"
          ref={incomingIconRef}
          type="button"
          aria-label={`Incoming requests${incomingRequestsBadgeCount ? ` (${incomingRequestsBadgeCount})` : ''}`}
          aria-disabled={incomingRequestsDisabled || requestsDockDisabled}
          disabled={requestsDockDisabled}
          onClick={
            requestsDockDisabled
              ? undefined
              : () => {
                  if (!incomingRequestsDisabled) acknowledgeRequestsLed()
                  if (spotlightIncoming) socialCue.onClick()
                  else onIncomingRequestsClick?.()
                }
          }
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            Requests
          </span>
          {requestsLedActive && !incomingRequestsDisabled && (
            <span className="dock-hit-area__notification-led" aria-hidden="true" />
          )}
          {incomingRequestsBadgeCount != null &&
            incomingRequestsBadgeCount > 0 &&
            !incomingRequestsDisabled && (
              <span className="dock-hit-area__badge" aria-hidden="true">
                {incomingRequestsBadgeCount > 99 ? '99+' : incomingRequestsBadgeCount}
              </span>
            )}
        </button>
        <button
          className={`dock-hit-area hit-play dock-hit-area--play${primaryPulse ? ' dock-hit-area--pulse dock-node--pulse' : ''}`}
          data-press-feedback-target=".fab-play"
          data-press-feedback="accent"
          type="button"
          aria-label={primaryLabel}
          disabled={effectivePrimaryDisabled}
          onClick={effectivePrimaryDisabled ? undefined : handlePrimaryAction}
        />
        <button
          className={`dock-hit-area hit-stats dock-hit-area--stats${publicUnavailableClass}`}
          data-press-feedback-target=".fab-icon.stats"
          type="button"
          aria-label={`Public meter${publicMeterBadgeCount ? ` (${publicMeterBadgeCount})` : ''}`}
          aria-disabled={publicMeterDisabled || dockDisabled}
          disabled={dockDisabled}
          onClick={
            dockDisabled
              ? undefined
              : () => {
                  if (!publicMeterDisabled) acknowledgePublicLed()
                  onPublicMeterClick?.()
                }
          }
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            Public meter
          </span>
          {publicLedActive && !publicMeterDisabled && (
            <span className="dock-hit-area__notification-led" aria-hidden="true" />
          )}
          {publicMeterBadgeCount != null && publicMeterBadgeCount > 0 && !publicMeterDisabled && (
            <span className="dock-hit-area__badge" aria-hidden="true">
              {publicMeterBadgeCount > 99 ? '99+' : publicMeterBadgeCount}
            </span>
          )}
        </button>
        <button
          className={`dock-hit-area hit-confessional dock-hit-area--confessional${confessionalFlash ? ` dock-hit-area--confessional-flash dock-hit-area--confessional-flash-${confessionalFlashTick % 2}` : ''}${confessionalPersistentFlash ? ' dock-hit-area--confessional-persistent' : ''}${confessionalSpecialStream ? ' dock-hit-area--confessional-special' : ''}`}
          data-press-feedback-target=".fab-icon.confessional"
          type="button"
          aria-label={
            confessionalSpecialStream
              ? 'Confessional — special Tribunal stream available'
              : `Confessional${confessionalBadgeCount ? ` (${confessionalBadgeCount})` : ''}`
          }
          disabled={dockDisabled || confessionalDisabled}
          aria-disabled={confessionalDisabled || dockDisabled}
          onClick={
            dockDisabled || confessionalDisabled
              ? undefined
              : () => {
                  if (!confessionalDisabled) acknowledgeConfessionalLed()
                  onToolClick?.()
                }
          }
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            Confessional
          </span>
          {confessionalLedActive && !confessionalDisabled && (
            <span className="dock-hit-area__notification-led" aria-hidden="true" />
          )}
          {confessionalSpecialStream && (
            <span className="dock-hit-area__special-badge" aria-hidden="true">
              !
            </span>
          )}
          {confessionalBadgeCount != null && confessionalBadgeCount > 0 && (
            <span className="dock-hit-area__badge dock-hit-area__badge--mission" aria-hidden="true">
              {confessionalBadgeCount > 99 ? '99+' : confessionalBadgeCount}
            </span>
          )}
        </button>
        <button
          ref={moreButtonRef}
          data-guest-save-step={guestSaveInviteActive ? 'more' : undefined}
          className={`dock-hit-area hit-more dock-hit-area--more${moreOpen ? ' dock-hit-area--active' : ''}${guestSaveInviteActive ? ' dock-hit-area--guest-save-invite' : ''}`}
          data-press-feedback-target=".fab-more-glyph"
          type="button"
          aria-label="More"
          aria-expanded={moreOpen && !dockDisabled}
          disabled={dockDisabled}
          onClick={dockDisabled ? undefined : () => setMoreOpen((open) => !open)}
        >
          <span className="game-control-dock__caption" aria-hidden="true">
            More
          </span>
        </button>
        {moreOpen && !dockDisabled && (
          <div
            ref={moreMenuRef}
            className="game-control-dock__more-menu"
            role="menu"
            aria-label="More destinations"
          >
            {(
              [
                ['settings', navAssetUrl('settings_approved_final.svg'), 'Settings'],
                ['profile', navAssetUrl('profile_approved_final.svg'), 'Profile'],
                ['rules', navAssetUrl('rules_approved_final.svg'), 'Rules'],
                ['leaderboard', navAssetUrl('hall_of_fame_approved_final.svg'), 'Hall of Fame'],
                ['store', `${BASE}/assets/icons/shop.svg`, 'Store'],
                [
                  'feedback',
                  `${BASE}/assets/side_utilities_button/feedback_v2.svg`,
                  'Report a bug',
                ],
              ] as const
            ).map(([destination, icon, label]) => (
              <button
                key={destination}
                type="button"
                role="menuitem"
                aria-label={label}
                title={
                  destination === 'profile' && guestSaveInviteActive
                    ? 'Create a profile to keep your season'
                    : label
                }
                data-guest-save-step={
                  destination === 'profile' && guestSaveInviteActive ? 'profile' : undefined
                }
                className={
                  destination === 'profile' && guestSaveInviteActive
                    ? 'game-control-dock__more-profile--guest-save-invite'
                    : undefined
                }
                onClick={() => {
                  setHouseMenuAudioEffect(true)
                  setMoreOpen(false)
                  onMoreClick?.(destination)
                }}
              >
                <img src={icon} alt="" aria-hidden="true" draggable={false} />
                <span className="game-control-dock__caption" aria-hidden="true">
                  {label}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </nav>
  )

  return (
    <>
      <AllPowerFauxTvEffect />
      {guestSaveInviteActive && (
        <GuestSaveSpotlightOverlay
          key={moreOpen ? 'profile' : 'more'}
          target={moreOpen ? 'profile' : 'more'}
        />
      )}
      {elevatedDuringOverlay ? createPortal(navigation, document.body) : navigation}
    </>
  )
}
