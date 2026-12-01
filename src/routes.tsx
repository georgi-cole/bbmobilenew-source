/**
 * routes.tsx — single source of truth for all app routes.
 *
 * To add a new screen:
 *   1. Create your screen component in src/screens/<Name>/<Name>.tsx
 *   2. Import it below
 *   3. Add a <Route> inside the AppShell layout route
 *   That's it — no other files need changing.
 */
import { createHashRouter, Navigate, type RouteObject } from 'react-router'

import AppShell from './components/layout/AppShell'
import RouteErrorBoundary from './components/RouteErrorBoundary/RouteErrorBoundary'
import RouteLoadingScreen from './components/RouteLoadingScreen/RouteLoadingScreen'
import HomeHub from './screens/HomeHub/HomeHub'
import NotFound from './screens/NotFound/NotFound'
import { Suspense, type ReactNode } from 'react'
import { lazyWithChunkRecovery } from './utils/lazyWithChunkRecovery'
import { isPracticeDayRuntime, PRACTICE_DAY_PATH } from './onboarding/practiceDayRuntime'

const lazy = lazyWithChunkRecovery
const includeQaTools = import.meta.env.VITE_CINEMATIC_PACK_EXTERNAL !== 'true'

const GameRoute = lazy(() => import('./routes/GameRoute'))
const ConfessionalRoute = lazy(() => import('./screens/DiaryRoom/ConfessionalRoute'))
const Houseguests = lazy(() => import('./screens/Houseguests/Houseguests'))
const Profile = lazy(() => import('./screens/Profile/Profile'))
const PlayerAccount = lazy(() => import('./screens/Profile/PlayerAccount'))
const EditProfile = lazy(() => import('./screens/Profile/EditProfile'))
const DressingRoom = lazy(() => import('./screens/Profile/DressingRoom'))
const ProfilePicker = lazy(() => import('./screens/ProfilePicker/ProfilePicker'))
const EmailUnsubscribe = lazy(() => import('./screens/EmailUnsubscribe/EmailUnsubscribe'))
const Leaderboard = lazy(() => import('./screens/Leaderboard/Leaderboard'))
const Credits = lazy(() => import('./screens/Credits/Credits'))
const Week = lazy(() => import('./screens/Week/Week'))
const CreatePlayer = lazy(() => import('./screens/CreatePlayer/CreatePlayer'))
const GameOver = lazy(() => import('./screens/GameOver/GameOver'))
const SelfEvicted = lazy(() => import('./screens/SelfEvicted/SelfEvicted'))
const Rules = lazy(() => import('./screens/Rules/Rules'))
const PracticeDay = lazy(() => import('./screens/PracticeDay/PracticeDay'))
const PracticeDayCoach = lazy(() => import('./screens/PracticeDay/PracticeDayCoach'))
const VoxPopuliRules = lazy(() => import('./screens/Rules/VoxPopuliRules'))
const PublicMeter = lazy(() => import('./screens/PublicMeter/PublicMeter'))
const AdvertisingPrivacy = lazy(() => import('./services/ads/AdvertisingPrivacy'))
const Settings = lazy(() => import('./screens/Settings/Settings'))
const SettingsAdminRoute = includeQaTools ? lazy(() => import('./routes/SettingsAdminRoute')) : null
const Store = lazy(() => import('./screens/Store/Store'))
const Legal = lazy(() => import('./screens/Legal/Legal'))
const CinematicPreview = includeQaTools
  ? lazy(() => import('./screens/CinematicPreview/CinematicPreview'))
  : null
const PhonePreviewPage = includeQaTools
  ? lazy(() => import('./screens/PhonePreviewPage/PhonePreviewPage'))
  : null
const SeasonRecapPreview = import.meta.env.DEV
  ? lazy(() => import('./screens/SeasonRecapPreview/SeasonRecapPreview'))
  : null
const ViewportReview = import.meta.env.DEV
  ? lazy(() => import('./screens/ViewportReview/ViewportReview'))
  : null
const ReleaseFixesPreview = import.meta.env.DEV
  ? lazy(() => import('./screens/ReleaseFixesPreview/ReleaseFixesPreview'))
  : null
const PresentationTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/PresentationTestPage/PresentationTestPage'))
  : null

const load = (element: ReactNode) => (
  <Suspense fallback={<RouteLoadingScreen />}>{element}</Suspense>
)

// These tools remain available in web QA and local development.
const GameDebug = includeQaTools ? lazy(() => import('./screens/GameDebug/GameDebug')) : null
const ConfessionalLab = includeQaTools
  ? lazy(() => import('./screens/ConfessionalLab/ConfessionalLab'))
  : null
const BroadcastManager = includeQaTools
  ? lazy(() => import('./screens/BroadcastManager/BroadcastManager'))
  : null
const GameManager = includeQaTools ? lazy(() => import('./screens/GameManager/GameManager')) : null
const RemoteManager = includeQaTools
  ? lazy(() => import('./screens/RemoteManager/RemoteManager'))
  : null

// Manual QA page. Normal release builds omit it; local production previews can
// opt in with VITE_ENABLE_QA_ROUTES=true.
const twistsQaEnabled =
  includeQaTools && (import.meta.env.DEV || import.meta.env.VITE_ENABLE_QA_ROUTES === 'true')
const TwistsTestPage = twistsQaEnabled
  ? lazy(() => import('./screens/TwistsTestPage/TwistsTestPage'))
  : null

// Dev-only CWGO competition test page.
const CwgoTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/CwgoTestPage/CwgoTestPage'))
  : null

// Dev-only Hold the Wall test page.
const HoldTheWallTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/HoldTheWallTestPage/HoldTheWallTestPage'))
  : null

// Dev-only Famous Figures test page.
const FamousFiguresTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/FamousFiguresTestPage/FamousFiguresTestPage'))
  : null

// Dev-only Silent Saboteur test page.
const SilentSaboteurTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/SilentSaboteurTestPage/SilentSaboteurTestPage'))
  : null

// Dev-only Risk Wheel test page.
const RiskWheelTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/RiskWheelTestPage/RiskWheelTestPage'))
  : null

// Dev-only Wildcard Western test page.
const WildcardWesternTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/WildcardWesternTestPage/WildcardWesternTestPage'))
  : null

// Dev-only Timing Bar test page.
const TimingBarTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/TimingBarTestPage/TimingBarTestPage'))
  : null

// Dev-only Grid of Luck test page.
const GridOfLuckTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/GridOfLuckTestPage/GridOfLuckTestPage'))
  : null

// Dev-only minigame lab for registry-backed QA.
const MinigameLab = import.meta.env.DEV
  ? lazy(() => import('./screens/MinigameLab/MinigameLab'))
  : null
const KeyboardGamesTestPage = import.meta.env.DEV
  ? lazy(() => import('./screens/KeyboardGamesTestPage/KeyboardGamesTestPage'))
  : null

// Dev-only, fully isolated Find Your Twin AI experiment. Production behavior is untouched.
const FindYourTwinExperiment = import.meta.env.DEV
  ? lazy(() => import('./screens/FindYourTwinExperiment/FindYourTwinExperiment'))
  : null

const FindYourTwin2 = import.meta.env.DEV
  ? lazy(() => import('./screens/FindYourTwin2/FindYourTwin2'))
  : null

// Dev-only, fully isolated Quick Tap AI experiment.
const QuickTapExperiment = import.meta.env.DEV
  ? lazy(() => import('./screens/QuickTapExperiment/QuickTapExperiment'))
  : null

// Dev-only direct route for tuning the Seasons spin-off.
const QuickTapSeasons = import.meta.env.DEV
  ? lazy(() => import('./screens/QuickTapSeasons/QuickTapSeasons'))
  : null
const MinigameTurnDemos = import.meta.env.DEV
  ? lazy(() => import('./screens/MinigameTurnDemos/MinigameTurnDemos'))
  : null

const appRoutes: RouteObject[] = [
  ...(CinematicPreview && PhonePreviewPage
    ? [
        {
          path: '/cinematic',
          element: load(<CinematicPreview />),
          errorElement: <RouteErrorBoundary />,
        },
        {
          path: '/phone-preview',
          element: load(<PhonePreviewPage />),
          errorElement: <RouteErrorBoundary />,
        },
      ]
    : []),
  ...(SeasonRecapPreview != null
    ? [
        {
          path: '/season-recap-test',
          element: (
            <Suspense fallback={null}>
              <SeasonRecapPreview />
            </Suspense>
          ),
          errorElement: <RouteErrorBoundary />,
        },
      ]
    : []),
  ...(ViewportReview != null
    ? [{ path: '/viewport-review', element: load(<ViewportReview />) }]
    : []),
  ...(ReleaseFixesPreview != null
    ? [
        {
          path: '/release-fixes',
          element: (
            <Suspense fallback={null}>
              <ReleaseFixesPreview />
            </Suspense>
          ),
        },
      ]
    : []),
  {
    path: '/',
    element: <AppShell />,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true, element: <HomeHub /> },
      { path: 'game', element: load(<GameRoute />) },
      { path: 'new-season', element: <Navigate to="/?menu=play" replace /> },
      { path: 'diary-room', element: load(<ConfessionalRoute />) },
      { path: 'houseguests', element: load(<Houseguests />) },
      { path: 'profile', element: load(<Profile />) },
      { path: 'profile/account', element: load(<PlayerAccount />) },
      { path: 'profile-edit', element: load(<EditProfile />) },
      { path: 'profile/dressing-room', element: load(<DressingRoom />) },
      { path: 'profile-picker', element: load(<ProfilePicker />) },
      { path: 'unsubscribe', element: load(<EmailUnsubscribe />) },
      { path: 'leaderboard', element: load(<Leaderboard />) },
      { path: 'credits', element: load(<Credits />) },
      { path: 'week', element: load(<Week />) },
      { path: 'create-player', element: load(<CreatePlayer />) },
      { path: 'game-over', element: load(<GameOver />) },
      { path: 'self-evicted', element: load(<SelfEvicted />) },
      { path: 'rules', element: load(<Rules />) },
      { path: PRACTICE_DAY_PATH, element: load(<PracticeDay />) },
      { path: 'vox-populi-rules', element: load(<VoxPopuliRules />) },
      { path: 'public-meter', element: load(<PublicMeter />) },
      { path: 'player-privacy', element: load(<AdvertisingPrivacy />) },
      {
        path: 'settings',
        element: load(<Settings />),
      },
      { path: 'store', element: load(<Store />) },
      { path: 'legal', element: load(<Legal />) },
      ...(SettingsAdminRoute
        ? [{ path: 'settingsatiste', element: load(<SettingsAdminRoute />) }]
        : []),
      ...(twistsQaEnabled && TwistsTestPage != null
        ? [
            {
              path: 'twists-test',
              element: (
                <Suspense fallback={null}>
                  <TwistsTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && CwgoTestPage != null
        ? [
            {
              path: 'cwgo-test',
              element: (
                <Suspense fallback={null}>
                  <CwgoTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && HoldTheWallTestPage != null
        ? [
            {
              path: 'htw-test',
              element: (
                <Suspense fallback={null}>
                  <HoldTheWallTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && FamousFiguresTestPage != null
        ? [
            {
              path: 'ff-test',
              element: (
                <Suspense fallback={null}>
                  <FamousFiguresTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && SilentSaboteurTestPage != null
        ? [
            {
              path: 'ss-test',
              element: (
                <Suspense fallback={null}>
                  <SilentSaboteurTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && RiskWheelTestPage != null
        ? [
            {
              path: 'rw-test',
              element: (
                <Suspense fallback={null}>
                  <RiskWheelTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && WildcardWesternTestPage != null
        ? [
            {
              path: 'ww-test',
              element: (
                <Suspense fallback={null}>
                  <WildcardWesternTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && TimingBarTestPage != null
        ? [
            {
              path: 'tb-test',
              element: (
                <Suspense fallback={null}>
                  <TimingBarTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && GridOfLuckTestPage != null
        ? [
            {
              path: 'gol-test',
              element: (
                <Suspense fallback={null}>
                  <GridOfLuckTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && MinigameLab != null
        ? [
            {
              path: 'minigame-lab',
              element: (
                <Suspense fallback={null}>
                  <MinigameLab />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && KeyboardGamesTestPage != null
        ? [
            {
              path: 'keyboard-games-test',
              element: (
                <Suspense fallback={null}>
                  <KeyboardGamesTestPage />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && FindYourTwinExperiment != null
        ? [
            {
              path: 'find-your-twin-experiment',
              element: (
                <Suspense fallback={null}>
                  <FindYourTwinExperiment />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && FindYourTwin2 != null
        ? [
            {
              path: 'find-your-twin-2',
              element: (
                <Suspense fallback={null}>
                  <FindYourTwin2 />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && QuickTapExperiment != null
        ? [
            {
              path: 'quick-tap-experiment',
              element: (
                <Suspense fallback={null}>
                  <QuickTapExperiment />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && PresentationTestPage != null
        ? [{ path: 'presentation-test', element: load(<PresentationTestPage />) }]
        : []),
      ...(import.meta.env.DEV && QuickTapSeasons != null
        ? [
            {
              path: 'quick-tap-seasons',
              element: (
                <Suspense fallback={null}>
                  <QuickTapSeasons />
                </Suspense>
              ),
            },
          ]
        : []),
      ...(import.meta.env.DEV && MinigameTurnDemos != null
        ? [{ path: 'minigame-turn-demos', element: load(<MinigameTurnDemos />) }]
        : []),
      ...(GameDebug && ConfessionalLab && BroadcastManager && GameManager && RemoteManager
        ? [
            { path: 'gamedebug', element: load(<GameDebug />) },
            { path: 'confessional-lab', element: load(<ConfessionalLab />) },
            { path: 'broadcast-manager', element: load(<BroadcastManager />) },
            { path: 'game-manager', element: load(<GameManager />) },
            { path: 'remote-manager', element: load(<RemoteManager />) },
          ]
        : []),
      { path: '*', element: <NotFound /> },
    ],
  },
]

export const router = createHashRouter(
  isPracticeDayRuntime
    ? [
        {
          element: (
            <>
              <AppShell />
              <Suspense fallback={null}>
                <PracticeDayCoach />
              </Suspense>
            </>
          ),
          errorElement: <RouteErrorBoundary />,
          children: [
            { index: true, element: null },
            { path: 'game', element: load(<GameRoute />) },
            { path: 'diary-room', element: load(<ConfessionalRoute />) },
            { path: 'rules', element: load(<Rules />) },
            { path: '*', element: <Navigate to="/game" replace /> },
          ],
        },
      ]
    : appRoutes
)
