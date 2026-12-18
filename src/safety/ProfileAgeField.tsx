import type { useProfileAgeConfirmation } from './useProfileAgeConfirmation'
import './PlayerSafetyScreen.css'

type Props = {
  id: string
  ageConfirmation: ReturnType<typeof useProfileAgeConfirmation>
  labelClassName: string
  inputClassName: string
  disabled: boolean
}

export default function ProfileAgeField({
  id,
  ageConfirmation,
  labelClassName,
  inputClassName,
  disabled,
}: Props) {
  if (!ageConfirmation.required) return null

  return (
    <>
      <label className={labelClassName} htmlFor={id}>
        Your real age <span aria-hidden="true">*</span>
      </label>
      <input
        id={id}
        className={inputClassName}
        aria-describedby={`${id}-help`}
        type="number"
        min={0}
        max={120}
        step={1}
        inputMode="numeric"
        required
        disabled={disabled}
        value={ageConfirmation.age}
        onChange={(event) => ageConfirmation.changeAge(event.target.value)}
      />
      <small id={`${id}-help`} className="player-safety__detail">
        We use your age group to determine which features are available. Only the age group is kept
        on this device.
      </small>
      {ageConfirmation.error && <p role="alert">{ageConfirmation.error}</p>}
    </>
  )
}
