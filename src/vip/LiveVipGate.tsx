import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useAppSelector } from '../store/hooks'
import { getLiveVipPurchaseProof, type LiveVipPurchaseProof } from './vipPurchaseService'
import './LiveVipGate.css'

const copy = {
  en: {
    store: 'View VIP',
    verify: 'Verify VIP',
    checking: 'Checking VIP…',
    missing: 'VIP couldn’t be verified. Restore purchases in the Marketplace and try again.',
  },
  bg: {
    store: 'Виж VIP',
    verify: 'Провери VIP',
    checking: 'Проверяваме VIP…',
    missing: 'Не успяхме да потвърдим VIP. Възстанови покупките в магазина и опитай отново.',
  },
  fr: {
    store: 'Voir le VIP',
    verify: 'Vérifier le VIP',
    checking: 'Vérification du VIP…',
    missing: 'VIP introuvable. Restaurez vos achats dans la boutique, puis réessayez.',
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
    <div className="live-vip-gate">
      <div>
        {!ownsVip && <a href={href}>{ui.store}</a>}
        <button type="button" onClick={() => void verify()} disabled={state === 'checking'}>
          {state === 'checking' ? ui.checking : ui.verify}
        </button>
      </div>
      {state === 'failed' && <p role="status">{ui.missing}</p>}
    </div>
  )
}
