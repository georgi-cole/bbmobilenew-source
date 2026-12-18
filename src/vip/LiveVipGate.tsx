import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import StoreProductIcon from '../components/StoreProductModal/StoreProductIcon'
import { useAppSelector } from '../store/hooks'
import { getLiveVipPurchaseProof, type LiveVipPurchaseProof } from './vipPurchaseService'
import './LiveVipGate.css'
import './marketplaceVipButton.css'

const copy = {
  en: {
    title: 'Live Chat pauses here',
    detail: 'Your free Live Chats return next game day.',
    store: 'Explore VIP',
    verify: 'Already VIP?',
    retry: 'Check again',
    checking: 'Checking your VIP…',
    missing: 'Restore purchases in the Marketplace, then check again.',
  },
  bg: {
    title: 'Чатът на живо е в пауза',
    detail: 'Безплатният ти чат на живо се връща на следващия игрови ден.',
    store: 'Разгледай VIP',
    verify: 'Вече имаш VIP?',
    retry: 'Провери отново',
    checking: 'Проверяваме твоя VIP…',
    missing: 'Възстанови покупките в магазина и провери отново.',
  },
  fr: {
    title: 'Pause du chat en direct',
    detail: 'Le chat en direct gratuit reprend le prochain jour de jeu.',
    store: 'Découvrir le VIP',
    verify: 'Déjà VIP ?',
    retry: 'Vérifier à nouveau',
    checking: 'Vérification de votre accès VIP…',
    missing: 'Restaurez vos achats dans la boutique, puis vérifiez à nouveau.',
  },
}

export default function LiveVipGate({
  locale,
  href,
  sync,
  onVerified,
}: {
  locale: keyof typeof copy
  href: string
  sync: (proof: LiveVipPurchaseProof, signal: AbortSignal) => Promise<Response>
  onVerified: () => void
}) {
  const ui = copy[locale]
  const titleId = useId()
  const ownsVip = useAppSelector((state) => state.vip?.isActive === true)
  const request = useRef<AbortController | null>(null)
  const [state, setState] = useState<'idle' | 'checking' | 'failed'>('idle')

  async function verify() {
    if (request.current && !request.current.signal.aborted) return
    const controller = new AbortController()
    request.current = controller
    setState('checking')
    try {
      const proof = await getLiveVipPurchaseProof()
      controller.signal.throwIfAborted()
      if (!proof || !(await sync(proof, controller.signal)).ok) {
        setState('failed')
        return
      }
      controller.signal.throwIfAborted()
      setState('idle')
      onVerified()
    } catch {
      if (!controller.signal.aborted) setState('failed')
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  const checkOwnedVip = useEffectEvent(() => void verify())
  useEffect(() => {
    if (ownsVip) checkOwnedVip()
    return () => request.current?.abort()
  }, [ownsVip])

  return (
    <section className="live-vip-gate" aria-labelledby={titleId}>
      <div className="live-vip-gate__intro" role="status">
        <span className="live-vip-gate__seal" aria-hidden="true">
          <StoreProductIcon name="vip" />
        </span>
        <div>
          <h4 id={titleId}>{ui.title}</h4>
          <p>{ui.detail}</p>
        </div>
      </div>
      <div className="live-vip-gate__actions">
        {(!ownsVip || state === 'failed') && (
          <a className="marketplace-vip-button live-vip-gate__offer" href={href}>
            {ui.store}
          </a>
        )}
        <button
          type="button"
          className="live-vip-gate__restore"
          onClick={() => void verify()}
          disabled={state === 'checking'}
          aria-busy={state === 'checking'}
        >
          {state === 'checking' ? ui.checking : state === 'failed' ? ui.retry : ui.verify}
        </button>
      </div>
      {state === 'failed' && (
        <p className="live-vip-gate__notice" role="status">
          {ui.missing}
        </p>
      )}
    </section>
  )
}
