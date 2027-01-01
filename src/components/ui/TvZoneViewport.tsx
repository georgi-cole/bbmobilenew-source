import type { ReactNode, Ref } from 'react'

/** Shared television cabinet. Progression and game effects belong to its caller. */
export default function TvZoneViewport({
  children,
  occupancyChip,
  className = '',
  bezelRef,
}: {
  children: ReactNode
  occupancyChip?: { label: string; ariaLabel: string } | null
  className?: string
  bezelRef?: Ref<HTMLDivElement>
}) {
  return (
    <div className="tv-zone__bezel" ref={bezelRef}>
      <div className="tv-zone__bezel-frame">
        {occupancyChip && (
          <span className="tv-zone__occupancy-chip" aria-label={occupancyChip.ariaLabel}>
            {occupancyChip.label}
          </span>
        )}
        <div
          className={['tv-zone__viewport', className].filter(Boolean).join(' ')}
          role="region"
          aria-label="Live game events display"
          aria-live="polite"
          aria-atomic="true"
        >
          {children}
        </div>
      </div>
    </div>
  )
}
