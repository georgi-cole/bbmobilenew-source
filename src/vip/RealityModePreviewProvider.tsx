import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import ConfirmExitModal from '../components/ConfirmExitModal/ConfirmExitModal'
import { useI18n } from '../i18n'
import { canUseAdultServices, subscribePlayerSafety } from '../safety/playerSafety'
import { observePlayerAccount, type PlayerAccount } from '../services/backend/playerSignIn'
import { useAppDispatch, useAppSelector } from '../store/hooks'
import { setGameUX } from '../store/settingsSlice'
import { selectOwnsDramaMode, setRealityModePreviewActive } from '../store/vipSlice'
import {
  claimRealityPreview,
  fetchRealityPreviewAvailability,
  getRealityPreviewPlatform,
  hasCompletedPreviewEviction,
  remainingPreviewTime,
  restoreRealityPreview,
  type RealityPreviewClaim,
} from './realityModePreview'
import { RealityModePreviewContext } from './realityModePreviewContext'
import { REALITY_MODE_PREVIEW } from './vipConfig'

const eligibilityKey = 'bbmobilenew:reality-preview-eligibility:v1'
type Eligibility = 'locked' | 'earned' | 'offered'

function readEligibility(): Eligibility {
  try {
    const value = localStorage.getItem(eligibilityKey)
    if (value === 'earned' || value === 'offered') return value
  } catch {
    // The current game can still qualify during this session.
  }
  return 'locked'
}

function persistEligibility(value: Eligibility) {
  try {
    localStorage.setItem(eligibilityKey, value)
  } catch {
    // Keep the offer available in memory when the device cannot save preferences.
  }
}

export default function RealityModePreviewProvider({
  children,
  hash,
  onSignIn,
}: {
  children: ReactNode
  hash: string
  onSignIn: () => void
}) {
  const dispatch = useAppDispatch()
  const { t, formatDate } = useI18n()
  const ageEligible = useSyncExternalStore(subscribePlayerSafety, canUseAdultServices, () => false)
  const supported = ageEligible && getRealityPreviewPlatform() !== null
  const ownsRealityMode = useAppSelector(selectOwnsDramaMode)
  const vipStatus = useAppSelector((state) => state.vip.status)
  const phase = useAppSelector((state) => state.game.phase)
  const completedEviction = useAppSelector(
    (state) =>
      state.game.mode !== 'survival' &&
      !state.game.pendingEviction &&
      hasCompletedPreviewEviction(state.game.history)
  )
  const [eligibility, setEligibility] = useState(readEligibility)
  const [available, setAvailable] = useState(false)
  const [account, setAccount] = useState<PlayerAccount | null | undefined>()
  const [status, setStatus] = useState<{ accountId: string; claim: RealityPreviewClaim | null }>()
  const [active, setActive] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const requestInFlight = useRef(false)
  const accountIdRef = useRef<string | undefined>(undefined)
  const previewWasActive = useRef(false)
  const availableClaim = status?.accountId === account?.id ? status?.claim : null
  const earned = eligibility !== 'locked'
  const canClaim =
    supported &&
    available &&
    !ownsRealityMode &&
    vipStatus !== 'idle' &&
    vipStatus !== 'loading' &&
    earned &&
    account !== undefined &&
    (!account || status?.accountId === account.id) &&
    !availableClaim

  useEffect(() => {
    if (!supported || !completedEviction || eligibility !== 'locked') return
    persistEligibility('earned')
    setEligibility('earned')
  }, [completedEviction, eligibility, supported])

  useEffect(() => {
    if (!supported || !earned) return
    let cancelled = false
    void fetchRealityPreviewAvailability()
      .then((enabled) => {
        if (!cancelled) setAvailable(enabled)
      })
      .catch(() => {
        if (!cancelled) setAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [earned, supported])

  useEffect(() => {
    if (!supported) return
    let stopped = false
    let stop: (() => void) | undefined
    void observePlayerAccount((next) => {
      if (stopped) return
      if (accountIdRef.current !== next?.id) {
        accountIdRef.current = next?.id
        dispatch(setRealityModePreviewActive(false))
      }
      setAccount(next)
    })
      .then((unsubscribe) => {
        if (stopped) unsubscribe()
        else stop = unsubscribe
      })
      .catch(() => {
        if (!stopped) setAccount(null)
      })
    return () => {
      stopped = true
      stop?.()
    }
  }, [dispatch, supported])

  const accountId = account?.id
  useEffect(() => {
    if (!supported || !accountId || ownsRealityMode) return
    let cancelled = false
    void restoreRealityPreview(accountId)
      .then((claim) => {
        if (!cancelled && accountIdRef.current === accountId)
          setStatus((current) =>
            current?.accountId === accountId && current.claim ? current : { accountId, claim }
          )
      })
      .catch(() => {
        if (!cancelled && accountIdRef.current === accountId)
          setStatus((current) =>
            current?.accountId === accountId ? current : { accountId, claim: null }
          )
      })
    return () => {
      cancelled = true
    }
  }, [accountId, ownsRealityMode, supported])

  useEffect(() => {
    const claim = supported ? availableClaim : null
    let timer: ReturnType<typeof setTimeout> | undefined
    const sync = () => {
      if (timer !== undefined) clearTimeout(timer)
      const remaining = claim ? remainingPreviewTime(claim) : 0
      const current = remaining > 0
      setActive(current)
      dispatch(setRealityModePreviewActive(current))
      if (previewWasActive.current && !current && !ownsRealityMode) {
        dispatch(setGameUX({ dramaMode: false }))
      }
      previewWasActive.current = current
      if (current) timer = setTimeout(sync, Math.ceil(remaining))
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      if (timer !== undefined) clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [availableClaim, dispatch, ownsRealityMode, supported])

  useEffect(() => {
    if (
      canClaim &&
      eligibility === 'earned' &&
      /^#\/game(?:[/?]|$)/.test(hash) &&
      phase === 'social_1'
    ) {
      persistEligibility('offered')
      setEligibility('offered')
      setOpen(true)
    }
  }, [canClaim, eligibility, hash, phase])

  function showOffer() {
    setFailed(false)
    setOpen(true)
    if (eligibility === 'earned') {
      persistEligibility('offered')
      setEligibility('offered')
    }
  }

  async function claim() {
    if (!accountId) {
      setOpen(false)
      onSignIn()
      return
    }
    if (requestInFlight.current || !canClaim) return
    requestInFlight.current = true
    setFailed(false)
    setBusy(true)
    try {
      const result = await claimRealityPreview(accountId)
      if (!result) throw new Error('The preview was not granted.')
      if (accountIdRef.current === accountId) {
        setStatus({ accountId, claim: result })
        if (remainingPreviewTime(result) > 0) {
          dispatch(setRealityModePreviewActive(true))
          dispatch(setGameUX({ dramaMode: true }))
        }
      }
    } catch {
      setFailed(true)
    } finally {
      requestInFlight.current = false
      setBusy(false)
    }
  }

  const expiresAt =
    supported && active && !ownsRealityMode ? (availableClaim?.expiresAt ?? null) : null
  const expiryLabel =
    expiresAt === null
      ? ''
      : formatDate(expiresAt, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
  const terms = t('realityPreview.terms', {
    days: REALITY_MODE_PREVIEW.days,
  })
  const offerDescription = account ? terms : `${terms} ${t('realityPreview.signInTerms')}`
  return (
    <RealityModePreviewContext.Provider value={{ canClaim, expiresAt, open: showOffer }}>
      {children}
      <ConfirmExitModal
        open={open && (canClaim || expiresAt !== null || busy)}
        title={t(expiresAt === null ? 'realityPreview.title' : 'realityPreview.active')}
        description={
          expiresAt === null
            ? offerDescription + (failed ? ` ${t('realityPreview.retry')}` : '')
            : t('realityPreview.expires', { date: expiryLabel })
        }
        confirmLabel={t(
          expiresAt !== null
            ? 'realityPreview.continue'
            : account
              ? 'realityPreview.claim'
              : 'realityPreview.signIn'
        )}
        cancelLabel={t('realityPreview.continue')}
        showCancel={expiresAt === null}
        busy={busy}
        onConfirm={expiresAt === null ? () => void claim() : () => setOpen(false)}
        onCancel={() => setOpen(false)}
      />
    </RealityModePreviewContext.Provider>
  )
}
