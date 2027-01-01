import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import GameBackButton from '../../components/ui/GameBackButton/GameBackButton'
import ConfirmExitModal from '../../components/ConfirmExitModal/ConfirmExitModal'
import { FEATURE_LOCALIZATION_SETTINGS } from '../../config/featureFlags'
import {
  isTutorialReplayEnabled,
  setTutorialReplayEnabled,
  subscribeTutorialPreferenceChanges,
} from '../../onboarding/tutorialGuidePreference'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import type { AppDispatch } from '../../store/store'
import {
  selectSettings,
  setDisplay,
  setGameUX,
  setLocalization,
  setSim,
  type SettingsState,
} from '../../store/settingsSlice'
import {
  selectHasDramaModeAccess,
  selectHasPublicModeAccess,
  selectIsVipActive,
} from '../../store/vipSlice'
import {
  REALITY_MODE_PRESETS,
  getProfileRealityAgeEligibility,
  type RealityModePreset,
} from '../../modes/realityMode'
import {
  LANGUAGE_OPTIONS,
  getLanguageNativeName,
  useI18n,
  type LanguagePreference,
  type TranslationKey,
} from '../../i18n'
import './Settings.css'
import {
  cinematicPackDownloads,
  requestCinematicPack,
  supportsCinematicDownloads,
  useCinematicPackDownload,
} from '../../cinematic/media/cinematicPackDownloads'
import { VIP_CINEMATIC_PACK } from '../../cinematic/media/vipCinematicPack'
import LiveSeasonSettings from '../../live/season/LiveSeasonSettings'

type LockedFeature = 'realityMode' | 'publicMode'

const REALITY_PRESET_LABEL_KEYS: Record<RealityModePreset, TranslationKey> = {
  casual: 'settings.realityStyle.casual',
  tv: 'settings.realityStyle.tv',
  adult: 'settings.realityStyle.adult',
}

const LOCKED_FEATURE_KEYS: Record<LockedFeature, TranslationKey> = {
  realityMode: 'settings.feature.realityMode',
  publicMode: 'settings.feature.publicMode',
}

type ToggleItem = {
  type: 'toggle'
  id: string
  label: string
  badge?: string
  description?: string
  disabled?: boolean
  gated?: boolean
  lockedFeature?: LockedFeature
  get: (s: SettingsState) => boolean
  onChange: (dispatch: AppDispatch, val: boolean) => void
}

type DropdownItem = {
  type: 'dropdown'
  id: string
  label: string
  options: { value: string; label: string; vipOnly?: boolean }[]
  get: (s: SettingsState) => string
  onChange: (dispatch: AppDispatch, val: string) => void
  description?: string
}

type SettingItem = ToggleItem | DropdownItem

interface SettingSection {
  id: string
  items: SettingItem[]
}

export default function Settings() {
  const dispatch = useAppDispatch()
  const pack = useCinematicPackDownload()
  const [packError, setPackError] = useState<string | null>(null)
  const [confirmRemovePack, setConfirmRemovePack] = useState(false)
  const [removingPack, setRemovingPack] = useState(false)
  const navigate = useNavigate()
  const settings = useAppSelector(selectSettings)
  const weekendGame = useAppSelector((state) => state.game)
  const weekendsLocked = weekendGame.firstRealWeekendStarted === true || weekendGame.week >= 6
  const isVipActive = useAppSelector(selectIsVipActive)
  const hasDramaMode = useAppSelector(selectHasDramaModeAccess)
  const firstSeasonReality = useAppSelector((state) => state.game?.firstSeasonReality === true)
  const hasPublicMode = useAppSelector(selectHasPublicModeAccess)
  const pendingPublicModeEnabled = useAppSelector((state) => state.game.pendingPublicModeEnabled)
  const activePublicModeEnabled = useAppSelector((state) => state.game.publicModeEnabled === true)
  const publicModeChangeNeedsNextDay = useAppSelector((state) => {
    const game = state.game
    const isSafeBoundary = ['season_start', 'week_start', 'week_end'].includes(game.phase)
    return game.mode !== 'survival' && game.voxPopuli?.status !== 'active' && !isSafeBoundary
  })
  const activeProfileId = useAppSelector((state) => state.profiles?.activeProfileId ?? null)
  const isGuest = useAppSelector((state) => state.profiles?.isGuest ?? false)
  const realityAgeEligibility = useAppSelector((state) =>
    getProfileRealityAgeEligibility(state.profiles)
  )
  const { systemLanguage, t } = useI18n()
  const hasRealityAccess = hasDramaMode || settings.gameUX.dramaModeAdminOverride
  const showRealitySettings = hasRealityAccess && (firstSeasonReality || settings.gameUX.dramaMode)
  const publicModeQueuedMessage =
    typeof pendingPublicModeEnabled === 'boolean'
      ? pendingPublicModeEnabled
        ? 'Queued — Public Mode becomes active at the next Day Start. The current cycle will finish normally.'
        : 'Queued — Public Mode turns off at the next Day Start. The current cycle will finish normally.'
      : undefined
  const [lockedFeature, setLockedFeature] = useState<LockedFeature | null>(null)
  const [publicModeNotice, setPublicModeNotice] = useState<boolean | null>(null)
  const [tutorialEnabled, setTutorialEnabled] = useState(() =>
    isTutorialReplayEnabled(activeProfileId, isGuest)
  )

  const languageOptions: DropdownItem['options'] = LANGUAGE_OPTIONS.map((option) => ({
    value: option.value,
    label:
      option.value === 'system'
        ? `${t('language.system')} · ${getLanguageNativeName(systemLanguage)}`
        : option.nativeName,
  }))
  const realityStyleOptions: DropdownItem['options'] = REALITY_MODE_PRESETS.map(({ value }) => ({
    value,
    label: t(REALITY_PRESET_LABEL_KEYS[value]),
  }))

  const localizationSections: SettingSection[] = FEATURE_LOCALIZATION_SETTINGS
    ? [
        {
          id: 'localization',
          items: [
            {
              type: 'dropdown',
              id: 'language',
              label: t('settings.language'),
              options: languageOptions,
              get: (s) => s.localization.language,
              onChange: (settingsDispatch, val) =>
                settingsDispatch(setLocalization({ language: val as LanguagePreference })),
              description: t('settings.language.description'),
            },
          ],
        },
      ]
    : []

  const sections: SettingSection[] = [
    {
      id: 'gameplay',
      items: [
        {
          type: 'toggle',
          id: 'weekends',
          disabled: weekendsLocked,
          description: weekendsLocked
            ? 'Weekends are locked for this season. Choose this setting before the first weekend begins or Day 6 starts.'
            : undefined,
          label: t('settings.weekends'),
          get: (s) => s.gameUX.weekendsEnabled,
          onChange: (settingsDispatch, val) =>
            settingsDispatch(setGameUX({ weekendsEnabled: val })),
        },
        {
          type: 'toggle',
          id: 'compactRoster',
          label: t('settings.compactMode'),
          get: (s) => s.gameUX.compactRoster,
          onChange: (settingsDispatch, val) => settingsDispatch(setGameUX({ compactRoster: val })),
        },
        {
          type: 'toggle',
          id: 'houseFeed',
          label: t('settings.houseFeed'),
          get: (s) => s.gameUX.houseFeed,
          onChange: (settingsDispatch, val) => settingsDispatch(setGameUX({ houseFeed: val })),
        },
        {
          type: 'toggle',
          id: 'dramaMode',
          label: t('settings.realityMode'),
          badge: t('common.store'),
          gated: true,
          lockedFeature: 'realityMode',
          get: (s) => s.gameUX.dramaMode,
          onChange: (settingsDispatch, val) =>
            settingsDispatch(
              setGameUX(
                val ? { dramaMode: true } : { dramaMode: false, dramaModeAdminOverride: false }
              )
            ),
        },
        {
          type: 'dropdown',
          id: 'realityModePreset',
          label: t('settings.realityStyle'),
          options: realityStyleOptions,
          get: (s) => s.gameUX.realityModePreset,
          onChange: (settingsDispatch, val) =>
            settingsDispatch(setGameUX({ realityModePreset: val as RealityModePreset })),
          description: t('settings.realityStyle.description'),
        },
        {
          type: 'toggle',
          id: 'romanceStorylines',
          label: t('settings.romanceStorylines'),
          get: (s) => s.gameUX.romanceStorylines,
          onChange: (settingsDispatch, val) =>
            settingsDispatch(setGameUX({ romanceStorylines: val })),
        },
        {
          type: 'toggle',
          id: 'publicMode',
          label: t('settings.publicMode'),
          badge: t('common.store'),
          gated: true,
          lockedFeature: 'publicMode',
          get: (s) => s.sim.publicMode,
          description: publicModeQueuedMessage,
          onChange: (settingsDispatch, val) =>
            settingsDispatch(
              setSim(
                val ? { publicMode: true } : { publicMode: false, publicModeAdminOverride: false }
              )
            ),
        },
      ],
    },
    {
      id: 'accessibility',
      items: [
        {
          type: 'toggle',
          id: 'highContrast',
          label: t('settings.highContrast'),
          get: (s) => s.display.highContrast,
          onChange: (settingsDispatch, val) => settingsDispatch(setDisplay({ highContrast: val })),
        },
        {
          type: 'toggle',
          id: 'reduceMotion',
          label: t('settings.reduceMotion'),
          get: (s) => s.display.reduceMotion,
          onChange: (settingsDispatch, val) => settingsDispatch(setDisplay({ reduceMotion: val })),
        },
        {
          type: 'toggle',
          id: 'animations',
          label: t('settings.animations'),
          get: (s) => s.gameUX.animations,
          onChange: (settingsDispatch, val) => settingsDispatch(setGameUX({ animations: val })),
        },
        {
          type: 'dropdown' as const,
          id: 'animationMode',
          label: 'Animation style',
          options: [
            { value: 'standard', label: 'Standard' },
            { value: 'cinematic', label: 'Cinematic', vipOnly: true },
          ],
          get: (s: SettingsState) =>
            !isVipActive ||
            s.gameUX.animationMode === 'standard' ||
            (supportsCinematicDownloads() && pack.status !== 'ready')
              ? 'standard'
              : 'cinematic',
          onChange: (settingsDispatch: AppDispatch, val: string) =>
            settingsDispatch(setGameUX({ animationMode: val as 'standard' | 'cinematic' })),
        },
      ],
    },
    {
      id: 'feedback',
      items: [
        {
          type: 'toggle',
          id: 'haptics',
          label: t('settings.hapticFeedback'),
          get: (s) => s.gameUX.useHaptics,
          onChange: (settingsDispatch, val) => settingsDispatch(setGameUX({ useHaptics: val })),
        },
      ],
    },
  ]

  const gameplaySettingIds = [
    'houseFeed',
    'publicMode',
    'dramaMode',
    'realityModePreset',
    'romanceStorylines',
    'weekends',
  ]
  const settingOrder = [
    ...gameplaySettingIds,
    'compactRoster',
    'animations',
    'animationMode',
    'reduceMotion',
    'highContrast',
    'haptics',
    'language',
  ]
  const orderedItems = [...sections, ...localizationSections]
    .flatMap((section) => section.items)
    .sort((left, right) => settingOrder.indexOf(left.id) - settingOrder.indexOf(right.id))

  useEffect(() => {
    if (settings.gameUX.realityModePreset === 'adult' && realityAgeEligibility !== 'adult') {
      dispatch(setGameUX({ realityModePreset: 'tv' }))
    }
  }, [dispatch, realityAgeEligibility, settings.gameUX.realityModePreset])

  useEffect(() => {
    const syncTutorialToggle = () =>
      setTutorialEnabled(isTutorialReplayEnabled(activeProfileId, isGuest))
    syncTutorialToggle()
    return subscribeTutorialPreferenceChanges(syncTutorialToggle)
  }, [activeProfileId, isGuest])

  function renderItem(item: SettingItem) {
    if (item.id === 'animationMode' && !settings.gameUX.animations) return null
    if (
      (item.id === 'realityModePreset' || item.id === 'romanceStorylines') &&
      !showRealitySettings
    ) {
      return null
    }
    switch (item.type) {
      case 'toggle': {
        const hasAccess =
          item.id === 'dramaMode'
            ? hasDramaMode || settings.gameUX.dramaModeAdminOverride
            : item.id === 'publicMode'
              ? hasPublicMode || settings.sim.publicModeAdminOverride
              : true
        const includedWithSeason = item.id === 'dramaMode' && firstSeasonReality
        const checked =
          includedWithSeason ||
          (item.id === 'weekends' && weekendsLocked
            ? weekendGame.weekendsEnabledForSeason !== false
            : item.gated && !hasAccess
              ? false
              : item.get(settings))
        const toggleControl = (
          <>
            <label className="settings-row__label">
              {item.label}
              {item.badge && !includedWithSeason && (
                <span className="settings-row__badge">{item.badge}</span>
              )}
            </label>
            <input
              type="checkbox"
              className="settings-toggle"
              checked={checked}
              disabled={item.disabled || includedWithSeason}
              onChange={(event) => {
                if (item.gated && !hasAccess) {
                  event.preventDefault()
                  setLockedFeature(item.lockedFeature ?? 'publicMode')
                  return
                }
                const nextValue = event.target.checked
                item.onChange(dispatch, nextValue)
                if (
                  item.id === 'publicMode' &&
                  publicModeChangeNeedsNextDay &&
                  nextValue !== activePublicModeEnabled
                ) {
                  setPublicModeNotice(nextValue)
                }
              }}
              aria-label={t('common.toggle', { setting: item.label })}
            />
          </>
        )
        return item.description ? (
          <div key={item.id} className="settings-row settings-row--col">
            <div className="settings-row settings-row--nested">{toggleControl}</div>
            <p className="settings-helper-text settings-helper-text--queued" role="status">
              {item.description}
            </p>
          </div>
        ) : (
          <div key={item.id} className="settings-row">
            {toggleControl}
          </div>
        )
      }

      case 'dropdown': {
        const value = item.get(settings)
        const descriptionId = item.description ? `setting-${item.id}-help` : undefined
        return (
          <div key={item.id} className="settings-row settings-row--dropdown">
            <label className="settings-row__label" htmlFor={`setting-${item.id}`}>
              {item.label}
            </label>
            <select
              aria-label={item.label}
              aria-describedby={descriptionId}
              id={`setting-${item.id}`}
              className="settings-select"
              value={value}
              onChange={(event) => {
                const option = item.options.find(
                  (candidate) => candidate.value === event.target.value
                )
                if (item.id === 'animationMode' && option?.vipOnly && !isVipActive) {
                  item.onChange(dispatch, event.target.value)
                  navigate('/store')
                  return
                }
                if (
                  item.id === 'animationMode' &&
                  event.target.value === 'cinematic' &&
                  supportsCinematicDownloads() &&
                  pack.status !== 'ready'
                ) {
                  requestCinematicPack()
                  return
                }
                if (item.id === 'animationMode') {
                  cinematicPackDownloads.choose(
                    event.target.value === 'cinematic' ? 'cinematic' : 'standard'
                  )
                  if (
                    event.target.value === 'standard' &&
                    value === 'cinematic' &&
                    supportsCinematicDownloads() &&
                    pack.status === 'ready'
                  ) {
                    setPackError(null)
                    setConfirmRemovePack(true)
                  }
                }
                item.onChange(dispatch, event.target.value)
              }}
            >
              {item.options.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                  disabled={option.value === 'adult' && realityAgeEligibility !== 'adult'}
                >
                  {option.label}
                  {option.vipOnly ? ` · ${t('common.vip')}` : ''}
                  {option.value === 'adult' && realityAgeEligibility !== 'adult'
                    ? ` · ${t('settings.requiresAdult')}`
                    : ''}
                </option>
              ))}
            </select>
            {item.description && (
              <p id={descriptionId} className="settings-helper-text">
                {item.description}
              </p>
            )}
          </div>
        )
      }
    }
  }

  const lockedFeatureLabel = lockedFeature
    ? t(LOCKED_FEATURE_KEYS[lockedFeature])
    : t('settings.feature.thisFeature')

  return (
    <div className="settings-screen settings-screen--basic">
      <header className="settings-screen__header">
        <h1 className="settings-screen__title">⚙️ {t('settings.title')}</h1>
        <GameBackButton
          className="settings-screen__back"
          label={t('common.goBack')}
          onClick={() => navigate(-1)}
        />
      </header>

      <div className="settings-content settings-content--flat">
        <LiveSeasonSettings />
        <button
          type="button"
          className="settings-row settings-row--vip"
          onClick={() => navigate('/store')}
        >
          <span>
            <strong className="settings-row__vip-title">{t('settings.vipTitle')}</strong>
            <small>{isVipActive ? t('settings.vipOwned') : t('settings.vipUnlock')}</small>
          </span>
          <span className="settings-row__vip-action">
            {isVipActive ? t('common.owned') : t('common.view')}
          </span>
        </button>
        <section className="settings-layout-group" aria-labelledby="settings-game-heading">
          <h2 id="settings-game-heading">Gameplay</h2>
          {orderedItems.filter((item) => gameplaySettingIds.includes(item.id)).map(renderItem)}
          <div className="settings-row settings-row--col">
            <div className="settings-row settings-row--nested">
              <label className="settings-row__label" htmlFor="setting-replay-tutorial">
                Replay tutorials
              </label>
              <input
                id="setting-replay-tutorial"
                type="checkbox"
                className="settings-toggle"
                checked={tutorialEnabled}
                onChange={(event) => {
                  const enabled = event.target.checked
                  setTutorialReplayEnabled(activeProfileId, isGuest, enabled)
                  setTutorialEnabled(enabled)
                }}
                aria-label="Toggle Replay tutorials"
              />
            </div>
            <p className="settings-helper-text">Show the in-game guides again.</p>
          </div>
        </section>
        <section className="settings-layout-group" aria-labelledby="settings-comfort-heading">
          <h2 id="settings-comfort-heading">Display and accessibility</h2>
          {orderedItems.filter((item) => !gameplaySettingIds.includes(item.id)).map(renderItem)}
        </section>
        <button
          type="button"
          className="settings-row settings-row--legal"
          onClick={() => navigate('/player-privacy', { state: { fromSettings: true } })}
        >
          <span>
            <strong>Advertising privacy</strong>
            <small>Ad choices and optional usage measurement</small>
          </span>
          <span aria-hidden="true">&rsaquo;</span>
        </button>
        <button
          type="button"
          className="settings-row settings-row--legal"
          onClick={() => navigate('/legal')}
        >
          <span>
            <strong>{t('settings.privacyTitle')}</strong>
            <small>{t('settings.privacyDescription')}</small>
          </span>
          <span aria-hidden="true">&rsaquo;</span>
        </button>
      </div>
      <ConfirmExitModal
        open={lockedFeature != null}
        title={t('settings.unlockTitle', { feature: lockedFeatureLabel })}
        description={t('settings.unlockDescription', { feature: lockedFeatureLabel })}
        confirmLabel={t('settings.viewStore')}
        cancelLabel={t('common.notNow')}
        onConfirm={() => {
          setLockedFeature(null)
          navigate('/store')
        }}
        onCancel={() => setLockedFeature(null)}
      />
      <ConfirmExitModal
        open={confirmRemovePack}
        title={removingPack ? 'Clearing the stage…' : 'Keep the cameras ready?'}
        description={
          packError ??
          `You’re back in Standard. Keep the cinematic animations for a quick comeback, or remove them to free up ${(VIP_CINEMATIC_PACK.totalBytes / 1_000_000).toFixed(1)} MB.`
        }
        confirmLabel="Remove animations"
        cancelLabel="Keep for later"
        busy={removingPack}
        onCancel={() => {
          setConfirmRemovePack(false)
          setPackError(null)
        }}
        onConfirm={() => {
          if (document.querySelector('[data-cinematic-active="true"]')) {
            setPackError('The cameras are still rolling. Let this scene finish first.')
            return
          }
          setPackError(null)
          setRemovingPack(true)
          void cinematicPackDownloads
            .remove()
            .then(() => {
              setConfirmRemovePack(false)
            })
            .catch(() =>
              setPackError(
                'Couldn’t remove the animations. Try again or keep them for later. You’re still in Standard.'
              )
            )
            .finally(() => setRemovingPack(false))
        }}
      />
      <ConfirmExitModal
        open={publicModeNotice != null}
        title="Changes will take effect on the next day"
        description={
          publicModeNotice
            ? 'Public Mode will become active at the next Day Start. Your current nominations, safety ceremony, and vote will finish normally.'
            : 'Public Mode will turn off at the next Day Start. Your current nominations, safety ceremony, and vote will finish normally.'
        }
        confirmLabel="Got it"
        showCancel={false}
        onConfirm={() => setPublicModeNotice(null)}
        onCancel={() => setPublicModeNotice(null)}
      />
    </div>
  )
}
