import { houseStoryBeatText, type visibleHouseStories } from '../../live/season/houseStoryCopy'
import type { RealityHouseStoryBeat } from '../../social/reality/types'

export default function HousePulseStories({
  stories,
  name,
  bg,
}: {
  stories: ReturnType<typeof visibleHouseStories>
  name: (id: string) => string
  bg: boolean
}) {
  if (!stories.length) return null
  const isShared = (eventId: string) =>
    stories.filter(({ beats }) => beats.some((beat) => beat.eventId === eventId)).length > 1
  function showBeat(beat: RealityHouseStoryBeat) {
    return (
      <>
        <small>
          {bg ? 'Ден' : 'Day'} {beat.day}
          {isShared(beat.eventId) && (bg ? ' · И в двете истории' : ' · Shared turning point')}
        </small>
        <p>{houseStoryBeatText(beat, name, bg)}</p>
      </>
    )
  }
  return (
    <section
      className="house-pulse__live-stories"
      aria-label={bg ? 'Истории в Хъба' : 'Hub stories'}
    >
      {stories.map(({ kind, threadId, beats, latest }) => {
        const title =
          kind === 'confidence'
            ? bg
              ? 'Дадена дума'
              : 'A word in confidence'
            : bg
              ? 'Съюз под въпрос'
              : 'A deal on shaky ground'
        return (
          <article className="house-pulse__card house-pulse__card--rivalry" key={threadId}>
            <h3>{title}</h3>
            {showBeat(latest)}
            {beats.length > 1 && (
              <details className="house-pulse__history">
                <summary>{bg ? 'По-рано в тази история' : 'Earlier in this story'}</summary>
                <ol className="house-pulse__story-timeline">
                  {beats.slice(0, -1).map((beat) => (
                    <li key={beat.eventId}>{showBeat(beat)}</li>
                  ))}
                </ol>
              </details>
            )}
          </article>
        )
      })}
    </section>
  )
}
