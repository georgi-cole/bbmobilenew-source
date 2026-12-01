import { exitPracticeDay, isPracticeDayRuntime } from '../../onboarding/practiceDayRuntime'
import './PracticeDay.css'

export default function PracticeDayExit() {
  if (!isPracticeDayRuntime) return null

  return (
    <button type="button" className="practice-day-exit" onClick={exitPracticeDay}>
      Exit tutorial
    </button>
  )
}
