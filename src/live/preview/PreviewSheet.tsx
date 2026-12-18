import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'

export default function PreviewSheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
    if (event.key !== 'Tab') return
    const controls = Array.from(
      ref.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]'
      ) ?? []
    )
    const first = controls[0]
    const last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
  return (
    <div className="tv-decision-modal live-preview-sheet" onKeyDown={onKeyDown}>
      <div
        ref={ref}
        className="tv-decision-modal__card live-preview-sheet__card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="live-preview-sheet__header">
          <GameBackButton label="Назад към играта" onClick={onClose} />
          <h2>{title}</h2>
        </header>
        <div className="live-preview-sheet__body">{children}</div>
      </div>
    </div>
  )
}
