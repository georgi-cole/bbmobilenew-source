import { describe, expect, it } from 'vitest'
import { createLiveNominationFixture } from '../../server/live/nominationAuthority'
import {
  buildLivePreviewChatCharacterFacts,
  getLivePreviewChatProfile,
} from '../../server/live/previewChatCharacter'
import { createLiveNominationSeason } from '../../server/live/seasonService'
import { MYSTERY_WILDCARD_BIOS } from '../../src/components/HousematesBioCinematic/housematesBioData'
import { getById } from '../../src/data/houseguests'

function fixture() {
  const initial = createLiveNominationFixture()
  return createLiveNominationSeason(
    initial.authority,
    initial.gameplay,
    initial.gameplay.players.filter((player) => !player.isUser).map((player) => player.id)
  )
}

describe('canonical identity grounding for LIVE dialogue', () => {
  it('gives both twins their authored female identity and explicit personal family relationship', () => {
    const season = fixture()
    const before = structuredClone(season)
    for (const targetId of ['lia', 'ali']) {
      const facts = buildLivePreviewChatCharacterFacts(season, targetId)
      expect(facts.identity).toEqual({ sex: 'Female', pronouns: 'she/her' })
      expect(facts.activeCast).toContainEqual({
        id: 'ali',
        name: 'Ali',
        sex: 'Female',
        pronouns: 'she/her',
      })
      expect(facts.knownRelationships).toEqual([
        {
          kind: 'identical twin sisters',
          participantIds: ['lia', 'ali'],
          includesYou: true,
          visibility: 'PUBLIC_IN_CAST',
        },
      ])
    }
    expect(season).toEqual(before)
  })

  it('lets other contestants know the relationship of the openly rostered twin pair', () => {
    const facts = buildLivePreviewChatCharacterFacts(fixture(), 'finn')
    expect(facts.identity).toEqual({ sex: getById('finn')!.sex, pronouns: 'he/him' })
    expect(facts.knownRelationships[0]).toMatchObject({
      includesYou: false,
      visibility: 'PUBLIC_IN_CAST',
    })
    const encoded = JSON.stringify(facts)
    for (const profile of MYSTERY_WILDCARD_BIOS) {
      expect(encoded).not.toContain(profile.privateDetail)
      expect(encoded).not.toContain(profile.introduction)
      expect(encoded).not.toContain(profile.prizePlan)
    }
    expect(encoded).not.toContain('unlock')
    expect(encoded).not.toContain('mission')
  })

  it('does not disclose an unrostered twin to another contestant or add her to the active cast', () => {
    const season = fixture()
    season.gameplay.players = season.gameplay.players.filter((player) => player.id !== 'ali')
    season.authority.context.activeActorIds = season.authority.context.activeActorIds.filter(
      (id) => id !== 'ali'
    )
    const otherActorFacts = buildLivePreviewChatCharacterFacts(season, 'finn')
    expect(otherActorFacts.knownRelationships).toEqual([])
    expect(otherActorFacts.activeCast.some((player) => player.id === 'ali')).toBe(false)
    expect(JSON.stringify(otherActorFacts)).not.toContain('twin')
    expect(buildLivePreviewChatCharacterFacts(season, 'lia').knownRelationships).toEqual([
      {
        kind: 'identical twin sisters',
        participantIds: ['lia', 'ali'],
        includesYou: true,
        visibility: 'PERSONAL_ONLY',
      },
    ])
  })

  it('retains the known relationship after a twin leaves but does not call her active', () => {
    const season = fixture()
    season.authority.context.activeActorIds = season.authority.context.activeActorIds.filter(
      (id) => id !== 'ali'
    )
    const facts = buildLivePreviewChatCharacterFacts(season, 'finn')
    expect(facts.knownRelationships[0].visibility).toBe('PUBLIC_IN_CAST')
    expect(facts.activeCast.some((player) => player.id === 'ali')).toBe(false)
  })

  it('uses the canonical profile lookup for regular, reserve and story contestants', () => {
    expect(getLivePreviewChatProfile('finn')).toBe(getById('finn'))
    expect(getLivePreviewChatProfile('pax')).toBe(getById('pax'))
    expect(getLivePreviewChatProfile('bella')).toBe(getById('bella'))
    expect(getLivePreviewChatProfile('lia')).toBe(
      MYSTERY_WILDCARD_BIOS.find((entry) => entry.id === 'lia')
    )
    expect(getLivePreviewChatProfile('not-an-authored-character')).toBeUndefined()
  })

  it('does not guess a human or unknown NPC identity from the displayed name', () => {
    const season = fixture()
    season.gameplay.players.find((player) => player.id === 'human')!.name = 'Ali'
    const unknown = season.gameplay.players.find((player) => player.id === 'mimi')!
    unknown.id = 'new-actor'
    unknown.name = 'Lia'
    season.authority.context.activeActorIds.push(unknown.id)
    const facts = buildLivePreviewChatCharacterFacts(season, 'new-actor')
    expect(facts.identity).toEqual({})
    expect(facts.activeCast).toContainEqual({ id: 'human', name: 'Ali' })
    expect(facts.activeCast).toContainEqual({ id: 'new-actor', name: 'Lia' })
    expect(facts.knownRelationships[0].includesYou).toBe(false)
  })
})
