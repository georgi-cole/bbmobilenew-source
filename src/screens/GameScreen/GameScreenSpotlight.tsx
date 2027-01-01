import { useState } from 'react'
import FullSizeCutoutImage from '../../components/FullSizeCutoutImage/FullSizeCutoutImage'
import ResolvedAvatarImage from '../../components/ResolvedAvatarImage/ResolvedAvatarImage'
import type { Player } from '../../types'
import { getProfilePhotoAvatarId, resolveInformalCutout } from '../../utils/avatar'

interface GameScreenSpotlightProps {
  player: Player
  isLeader: boolean
  onOpenProfile: () => void
}

export default function GameScreenSpotlight({
  player,
  isLeader,
  onOpenProfile,
}: GameScreenSpotlightProps) {
  const [cutoutFailed, setCutoutFailed] = useState(false)
  const showCutout =
    !cutoutFailed && (resolveInformalCutout(player) || getProfilePhotoAvatarId(player.avatar))
  const role = isLeader ? 'Leader of the Hub' : 'Your player'

  return (
    <aside className="game-spotlight" aria-label={`${role}: ${player.name}`}>
      {showCutout ? (
        <FullSizeCutoutImage
          className="game-spotlight__photo"
          player={player}
          alt=""
          onError={() => setCutoutFailed(true)}
        />
      ) : (
        <ResolvedAvatarImage
          className="game-spotlight__photo game-spotlight__photo--avatar"
          id={player.id}
          name={player.name}
          avatar={player.avatar}
          isUser={player.isUser}
          alt=""
        />
      )}
      <div className="game-spotlight__caption">
        <span className="game-spotlight__role">{role}</span>
        <h2>{player.name}</h2>
        <button type="button" className="game-spotlight__profile" onClick={onOpenProfile}>
          View profile <span aria-hidden="true">↗</span>
        </button>
      </div>
    </aside>
  )
}
