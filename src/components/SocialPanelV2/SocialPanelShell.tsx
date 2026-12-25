import type { KeyboardEventHandler, ReactNode, Ref } from 'react'
import GameBackButton from '../ui/GameBackButton/GameBackButton'

export interface SocialPanelShellProps {
  children: ReactNode
  resources: { energy: number; influence: number; info: number }
  onClose: () => void
  dramaMode?: boolean
  weekendActive?: boolean
  title?: string
  subtitle?: string
  dialogLabel?: string
  closeLabel?: string
  skipLabel?: string
  bodyId?: string
  modalClassName?: string
  fullscreen?: boolean
  dialogRef?: Ref<HTMLDivElement>
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  overlays?: ReactNode
}

/** The shared Social sheet; gameplay and LIVE supply their own controlled content. */
export default function SocialPanelShell({
  children,
  resources: { energy, influence, info },
  onClose,
  dramaMode = false,
  weekendActive = false,
  title = weekendActive ? 'Weekend Social' : dramaMode ? 'Reality Mode' : 'Social Phase',
  subtitle = 'Hub relationships',
  dialogLabel = weekendActive ? 'Weekend Social' : 'Social Phase',
  closeLabel = 'Close social panel',
  skipLabel = 'Skip to actions',
  bodyId = 'sp2-body',
  modalClassName = '',
  fullscreen = false,
  dialogRef,
  onKeyDown,
  overlays,
}: SocialPanelShellProps) {
  return (
    <div
      ref={dialogRef}
      onKeyDown={onKeyDown}
      className={`sp2-backdrop${weekendActive ? ' sp2-backdrop--weekend' : ''}${fullscreen ? ' sp2-backdrop--live-season' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={dialogLabel}
    >
      <a className="sp2-skip-link" href={`#${bodyId}`}>
        {skipLabel}
      </a>
      <div
        className={`sp2-modal${dramaMode ? ' sp2-modal--drama' : ' sp2-modal--normal'}${weekendActive ? ' sp2-modal--weekend' : ''}${modalClassName ? ` ${modalClassName}` : ''}`}
      >
        <header className="sp2-header" data-reality-tutorial="social-header">
          <span className="sp2-header__identity">
            <span className="sp2-header__title">{title}</span>
            {!weekendActive && <span className="sp2-header__subtitle">{subtitle}</span>}
          </span>
          <div
            className={`sp2-header__resources${dramaMode ? '' : ' sp2-header__resources--normal'}${weekendActive ? ' sp2-header__resources--weekend' : ''}`}
            data-reality-tutorial="resources"
          >
            <span className="sp2-energy-chip" aria-live="polite" aria-label={`Energy: ${energy}`}>
              <span aria-hidden="true">⚡</span>
              <span className="sp2-resource-label">Energy</span> {energy}
            </span>
            <button
              type="button"
              className="sp2-resource-chip sp2-resource-chip--influence"
              aria-live="polite"
              aria-label={`Influence: ${influence}`}
              title="Influence"
            >
              <span aria-hidden="true">🤝</span>
              <span className="sp2-resource-label">Influence</span> {influence}
            </button>
            <button
              type="button"
              className="sp2-resource-chip sp2-resource-chip--info"
              aria-live="polite"
              aria-label={`Info: ${info}`}
              title="Information"
            >
              <span aria-hidden="true">💡</span>
              <span className="sp2-resource-label">Information</span> {info}
            </button>
          </div>
          <GameBackButton className="sp2-header__close" label={closeLabel} onClick={onClose} />
        </header>
        {children}
      </div>
      {overlays}
    </div>
  )
}
