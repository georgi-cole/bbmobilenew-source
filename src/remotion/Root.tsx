import { Composition } from 'remotion'
import { CinematicComposition } from '../cinematic/components/CinematicComposition'
import { CINEMATIC_CONFIG } from '../cinematic/config/cinematicConfig'
import { TwinShockIntroBackground } from './TwinShockIntroBackground'

export const RemotionRoot = () => (
  <>
    <Composition
      id={CINEMATIC_CONFIG.compositionId}
      component={CinematicComposition}
      durationInFrames={CINEMATIC_CONFIG.durationInFrames}
      fps={CINEMATIC_CONFIG.fps}
      width={CINEMATIC_CONFIG.width}
      height={CINEMATIC_CONFIG.height}
    />
    <Composition
      id="BigEyeCinematicBackground"
      component={CinematicComposition}
      durationInFrames={CINEMATIC_CONFIG.durationInFrames}
      fps={CINEMATIC_CONFIG.fps}
      width={720}
      height={1280}
      defaultProps={{ audioMode: 'silent', credits: [] }}
    />
    <Composition
      id="BigEyeCinematicBackgroundLandscape"
      component={CinematicComposition}
      durationInFrames={CINEMATIC_CONFIG.durationInFrames}
      fps={CINEMATIC_CONFIG.fps}
      width={1280}
      height={720}
      defaultProps={{ audioMode: 'silent', credits: [] }}
    />
    <Composition
      id="TwinShockIntroBackground"
      component={TwinShockIntroBackground}
      durationInFrames={486}
      fps={30}
      width={540}
      height={960}
    />
  </>
)
