import { useState } from 'react'
import '../../live/season/LiveSeason.css'

const sampleMessage = 'How are you feeling about the first day?'

export default function PracticeLiveChat({ name }: { name: string }) {
  const [stage, setStage] = useState<'compose' | 'reading' | 'complete'>('compose')

  return (
    <section
      className="live-season-chat"
      aria-label="Practice Live Chat"
      data-practice-live-reading={stage === 'reading' ? '' : undefined}
    >
      <header className="live-season-chat__heading">
        <div>
          <span className="live-season-chat__mode">Live · Practice</span>
          <h3>Talk to {name}</h3>
        </div>
      </header>
      {stage !== 'compose' ? (
        <div className="live-season-chat__log" role="log" aria-label="Practice conversation">
          <article className="live-season-chat__message live-season-chat__message--user">
            <header>You</header>
            <p>{sampleMessage}</p>
          </article>
          <article className="live-season-chat__message">
            <header>{name}</header>
            <p>I’m still getting a feel for everyone. It’s good to have someone check in.</p>
          </article>
        </div>
      ) : (
        <>
          <p>Try a sample message. In a season with Live Chat, you can say it in your own words.</p>
          <div className="live-season-chat__form">
            <span>{sampleMessage}</span>
            <button
              type="button"
              className="live-season-chat__send"
              data-practice-live-send
              onClick={() => setStage('reading')}
            >
              Send
            </button>
          </div>
        </>
      )}
      {stage === 'reading' && (
        <button
          type="button"
          className="season-tutorial__secondary"
          onClick={() => setStage('complete')}
        >
          Continue to Social moves
        </button>
      )}
    </section>
  )
}
