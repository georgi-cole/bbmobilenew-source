import './LiveSeason.css'

export const LOW_LIVE_POWER = 0.1

export function LivePowerMeter({
  label,
  level,
  bg,
}: {
  label: string
  level: number
  bg: boolean
}) {
  const fill = Math.max(0, Math.min(1, level))
  const status =
    fill === 0
      ? bg
        ? 'Изчерпана'
        : 'Depleted'
      : fill < LOW_LIVE_POWER
        ? bg
          ? 'Почти изчерпана'
          : 'Running low'
        : bg
          ? 'Налична'
          : 'Available'
  return (
    <div
      className="live-season-chat__power"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={fill * 100}
      aria-valuetext={status}
      data-low={fill < LOW_LIVE_POWER || undefined}
    >
      <span>{label}</span>
      <span className="live-season-chat__power-track">
        <span style={{ transform: `scaleX(${fill})` }} />
      </span>
    </div>
  )
}
