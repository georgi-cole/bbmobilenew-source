import { getById } from '../../src/data/houseguests'
import { MYSTERY_WILDCARD_BIOS } from '../../src/components/HousematesBioCinematic/housematesBioData'
import type { LiveStoredSeason } from './seasonService'

export function getLivePreviewChatProfile(id: string) {
  return getById(id) ?? MYSTERY_WILDCARD_BIOS.find((entry) => entry.id === id)
}

export interface LivePreviewChatIdentity {
  sex?: string
  pronouns?: 'she/her' | 'he/him' | 'they/them'
}

export interface LivePreviewChatFamilyRelationship {
  kind: 'identical twin sisters'
  participantIds: string[]
  includesYou: boolean
  visibility: 'PUBLIC_IN_CAST' | 'PERSONAL_ONLY'
}

function identityFor(id: string, isUser: boolean): LivePreviewChatIdentity {
  // The human's identity is not inferred from a name or from a matching NPC id.
  if (isUser) return {}
  const profile = getLivePreviewChatProfile(id)
  if (!profile) return {}
  const pronouns =
    profile.sex === 'Female'
      ? 'she/her'
      : profile.sex === 'Male'
        ? 'he/him'
        : profile.sex === 'Non-binary'
          ? 'they/them'
          : undefined
  return { sex: profile.sex.slice(0, 40), ...(pronouns ? { pronouns } : {}) }
}

/**
 * Stable authored identity and family facts, separate from mutable relationships.
 * This LIVE profile has separate, openly rostered contestants and no hidden
 * Twin Shock scheduler. Lia and Ali's family relationship is public when both
 * have roster entries, including after an eviction. When only one is rostered,
 * the relationship stays personal knowledge of the twins; it is not supplied
 * to an unrelated actor. No wildcard privateDetail or hidden mission is copied.
 */
export function buildLivePreviewChatCharacterFacts(season: LiveStoredSeason, targetId: string) {
  if (!('gameplay' in season)) throw new Error('Unsupported LIVE chat character state')
  const { players } = season.gameplay
  const target = players.find((player) => player.id === targetId && !player.isUser)
  if (!target) throw new Error('Unsupported LIVE chat character')
  // The authored Lia/Ali biographies establish this pair. Keep this identity
  // fact independent of the browser-only Twin Shock runtime and its store.
  const twinIds = ['lia', 'ali']
  const isTwin = twinIds.includes(targetId)
  const twinsPublic = twinIds.every((id) =>
    players.some((player) => player.id === id && !player.isUser)
  )
  const knownRelationships: LivePreviewChatFamilyRelationship[] =
    twinsPublic || isTwin
      ? [
          {
            kind: 'identical twin sisters',
            participantIds: [...twinIds],
            includesYou: isTwin,
            visibility: twinsPublic ? 'PUBLIC_IN_CAST' : 'PERSONAL_ONLY',
          },
        ]
      : []

  return {
    identity: identityFor(targetId, false),
    activeCast: players
      .filter((player) => season.authority.context.activeActorIds.includes(player.id))
      .map((player) => ({
        id: player.id,
        name: player.name.slice(0, 160),
        ...identityFor(player.id, player.isUser),
      })),
    knownRelationships,
  }
}
