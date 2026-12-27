import { useMemo } from 'react'
import { useI18n } from '../../i18n'
import { houseStoryBeatText, visibleHouseStories } from '../../live/season/houseStoryCopy'
import { useAppSelector } from '../../store/hooks'

export interface HouseStoryLogEntry {
  id: string
  type: 'social'
  text: string
  day: string
  label: string
  headline: string
  recent: boolean
}

export function useHouseStoryLog(): HouseStoryLogEntry[] {
  const game = useAppSelector((state) => state.game)
  const reality = useAppSelector((state) => state.social?.reality)
  const { language } = useI18n()
  const bg = language.startsWith('bg')

  return useMemo(() => {
    if (game.liveSeason?.houseStoryVersion !== 1 || !reality) return []
    const human = game.players.find((player) => player.isUser)
    if (!human) return []
    const names = new Map(game.players.map(({ id, name }) => [id, name]))
    const entries = new Map<string, { event: HouseStoryLogEntry; sequence: number }>()
    for (const { kind, beats } of visibleHouseStories(reality, game.gameId, human.id)) {
      const label =
        kind === 'confidence'
          ? bg
            ? 'Дадена дума'
            : 'A word in confidence'
          : bg
            ? 'Съюз под въпрос'
            : 'A deal on shaky ground'
      for (const beat of beats) {
        const id = `live-story:${game.gameId}:${beat.eventId}`
        const existing = entries.get(id)
        if (existing) {
          existing.event.label += ` · ${label}`
          continue
        }
        entries.set(id, {
          sequence: Number(beat.eventId.split('-').at(-1)),
          event: {
            id,
            type: 'social',
            text: houseStoryBeatText(beat, (playerId) => names.get(playerId) ?? playerId, bg),
            day: `${bg ? 'Ден' : 'Day'} ${beat.day}`,
            label,
            headline: bg ? 'История в Хъба' : 'Hub story',
            recent: beat.day >= game.week - 1,
          },
        })
      }
    }
    return [...entries.values()].sort((a, b) => b.sequence - a.sequence).map(({ event }) => event)
  }, [game.liveSeason?.houseStoryVersion, game.gameId, game.players, game.week, reality, bg])
}
