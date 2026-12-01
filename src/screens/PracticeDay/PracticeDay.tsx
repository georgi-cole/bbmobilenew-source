import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { PRACTICE_DAY_EXIT, PRACTICE_DAY_QUERY } from '../../onboarding/practiceDayRuntime'
import './PracticeDay.css'

export default function PracticeDay() {
  const navigate = useNavigate()
  const { state } = useLocation()
  const frame = useRef<HTMLIFrameElement>(null)
  const source = new URL(import.meta.env.BASE_URL, window.location.href)
  source.searchParams.set(PRACTICE_DAY_QUERY, '1')
  source.hash = '/game'

  useEffect(() => {
    function closePractice(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.data !== PRACTICE_DAY_EXIT) return
      if (state?.fromHelpMenu === true) void navigate(-1)
      else void navigate('/?menu=how-to-play', { replace: true })
    }
    window.addEventListener('message', closePractice)
    return () => window.removeEventListener('message', closePractice)
  }, [navigate, state])

  return (
    <iframe ref={frame} className="practice-day-frame" src={source.href} title="Day 1 tutorial" />
  )
}
