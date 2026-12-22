import { useState } from 'react'
import { useAppSelector } from '../../store/hooks'
import {
  getSocialEnergyRechargeCount,
  SOCIAL_ENERGY_RECHARGE_DAILY_LIMIT,
  todayAdDate,
} from '../../store/adsSlice'
import {
  canShowAd,
  getAdAvailabilityMessage,
  SOCIAL_ENERGY_RECHARGE_REWARD,
} from '../../services/ads/adsService'
import { getVerifiedReplyAdUnit } from '../../services/ads/admobBridge'
import { useRewardedAd } from '../../services/ads/useRewardedAd'
import { liveSeasonClient } from './client'
import { LIVE_REPLY_AD_REWARD } from './protocol'

export default function LiveChatRecharge({
  bg,
  replies = false,
}: {
  bg: boolean
  replies?: boolean
}) {
  const { pending, request } = useRewardedAd()
  const [confirming, setConfirming] = useState(false)
  const [notice, setNotice] = useState<string>()
  const canRecharge = useAppSelector((state) => canShowAd('social_energy_recharge', state))
  const adsLeft = useAppSelector(
    (state) =>
      SOCIAL_ENERGY_RECHARGE_DAILY_LIMIT - getSocialEnergyRechargeCount(state.ads, todayAdDate())
  )
  const adUnit = replies ? getVerifiedReplyAdUnit() : null

  async function recharge() {
    setNotice(undefined)
    setConfirming(true)
    const { seasonId, day } = liveSeasonClient.getSnapshot()
    try {
      const claim = adUnit ? await liveSeasonClient.beginReplyAd(adUnit) : null
      if (replies && !claim) {
        setNotice(
          bg
            ? 'В момента няма реклама за още отговори.'
            : 'An ad for more replies is unavailable right now.'
        )
        await liveSeasonClient.refresh()
        return
      }
      const earned = await request(
        'social_energy_recharge',
        claim ? { customData: `live:${claim}` } : undefined
      )
      if (!earned) {
        setNotice(
          bg
            ? 'Рекламата не завърши. Можеш да опиташ отново.'
            : (getAdAvailabilityMessage() ?? 'The ad did not finish. You can try again.')
        )
        return
      }
      if (!claim) return
      // AdMob can send confirmation shortly after the video closes.
      for (let attempt = 0; attempt < 5; attempt++) {
        const state = liveSeasonClient.getSnapshot()
        if (state.seasonId !== seasonId || state.day !== day) return
        await liveSeasonClient.refresh()
        if (liveSeasonClient.getSnapshot().session?.limit.vipReplies?.gameDayRemaining) return
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
      }
      setNotice(
        bg
          ? 'Изчакваме потвърждение за отговорите.'
          : 'Your bonus replies are awaiting confirmation. Check Live Chat in a moment.'
      )
    } finally {
      setConfirming(false)
    }
  }

  if (adsLeft <= 0 && !notice)
    return (
      <p className="live-season-chat__notice">
        {bg
          ? 'Използва петте си реклами за презареждане днес.'
          : 'You used all five ad recharges for today.'}
      </p>
    )
  if ((!canRecharge || (replies && !adUnit)) && !notice) return null
  return (
    <div className="live-season-chat__recharge">
      {canRecharge && (!replies || adUnit) && (
        <button
          type="button"
          className="live-season-chat__check-reply"
          disabled={pending || confirming}
          onClick={() => void recharge()}
        >
          {pending || confirming
            ? bg
              ? 'Изчакване…'
              : 'Checking ad reward…'
            : replies
              ? bg
                ? `Реклама за +${LIVE_REPLY_AD_REWARD} отговора и +${SOCIAL_ENERGY_RECHARGE_REWARD} енергия`
                : `Watch ad for +${LIVE_REPLY_AD_REWARD} replies and +${SOCIAL_ENERGY_RECHARGE_REWARD} Energy`
              : bg
                ? `Реклама за +${SOCIAL_ENERGY_RECHARGE_REWARD} енергия`
                : `Watch ad for +${SOCIAL_ENERGY_RECHARGE_REWARD} Energy`}
        </button>
      )}
      {notice && (
        <p className="live-season-chat__notice" role="status">
          {notice}
        </p>
      )}
    </div>
  )
}
