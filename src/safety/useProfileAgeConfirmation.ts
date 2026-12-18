import { useState } from 'react'
import { ageBandForAge, declarePlayerAge, getPlayerSafety } from './playerSafety'
import { usePlayerSafety } from './usePlayerSafety'

export function useProfileAgeConfirmation() {
  const record = usePlayerSafety()
  const [age, setAge] = useState('')
  const [error, setError] = useState('')
  const required = record === null

  function changeAge(value: string) {
    setAge(value)
    setError('')
  }

  function confirm() {
    if (getPlayerSafety() || declarePlayerAge(age)) return true
    setError('Your age group could not be saved. Please try again.')
    return false
  }

  return {
    age,
    error,
    required,
    valid: !required || ageBandForAge(age) !== null,
    changeAge,
    confirm,
  }
}
