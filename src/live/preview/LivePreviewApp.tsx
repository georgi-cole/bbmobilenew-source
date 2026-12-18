import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import GameControlDock from '../../components/GameControlDock/GameControlDock'
import GameTopChip from '../../components/GameTopChip/GameTopChip'
import HouseguestGrid from '../../components/HouseguestGrid/HouseguestGrid'
import LiveSocialPanel from '../../components/SocialPanelV2/LiveSocialPanel'
import TopUtilityButton from '../../components/TopUtilityButton/TopUtilityButton'
import TvZoneViewport from '../../components/ui/TvZoneViewport'
import { LivePreviewClient, type PreviewClientState } from './client'
import LivePreviewSettings from './LivePreviewSettings'
import LivePreviewStage from './LivePreviewStage'
import PreviewSheet from './PreviewSheet'
import {
  createLivePreviewPresentationStore,
  projectLivePreviewPlayers,
  replaceLivePreviewSession,
} from './presentationStore'
import { describePreviewStage, publicPreviewBroadcasts } from './stageInfo'
import type { PreviewOperation, PreviewSession } from './types'
import '../../components/TvDecisionModal/TvDecisionModal.css'
import './LivePreviewApp.css'

function LivePreviewGame({
  client,
  state,
  session,
}: {
  client: LivePreviewClient
  state: PreviewClientState
  session: PreviewSession
}) {
  const [store] = useState(() => createLivePreviewPresentationStore(session))
  const [socialOpen, setSocialOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [stageOpen, setStageOpen] = useState(false)
  const [info, setInfo] = useState<'home' | 'log' | 'unavailable' | null>(null)
  const [targetId, setTargetId] = useState('lia')
  useLayoutEffect(() => {
    store.dispatch(replaceLivePreviewSession(session))
  }, [store, session])
  const { view } = session
  const players = projectLivePreviewPlayers(session)
  const npcIds = view.activeActorIds.filter((id) => id !== view.player.id)
  const selectedTargetId = npcIds.includes(targetId) ? targetId : (npcIds[0] ?? '')
  const blocked = state.busy || Boolean(state.pending)
  const stage = describePreviewStage(session)
  function openSocial(id?: string) {
    if (id) setTargetId(id)
    setStageOpen(false)
    setSettingsOpen(false)
    setInfo(null)
    setSocialOpen(true)
  }
  function openSettings() {
    setSocialOpen(false)
    setStageOpen(false)
    setInfo(null)
    setSettingsOpen(true)
  }
  function command(operation: PreviewOperation, payload?: Record<string, unknown>) {
    if (blocked) return
    setStageOpen(false)
    void client.command(operation, payload).catch(() => undefined)
  }
  const overlay = socialOpen || settingsOpen || stageOpen || Boolean(info)
  return (
    <Provider store={store}>
      <MemoryRouter>
        <div className="app-shell live-preview-app">
          <main className="app-shell__main">
            <div
              className="game-screen game-screen-shell live-preview-game"
              data-game-mode="classic"
              aria-busy={state.busy}
            >
              <section className="tv-zone" aria-label="Game action zone">
                <div className="tv-zone__head tv-zone__head--compact-phase">
                  <div className="tv-zone__head-phase">
                    <GameTopChip
                      label={stage.title}
                      compactLabel={stage.title}
                      ariaLabel={stage.title}
                      tone="accent"
                      className="tv-zone__head-chip tv-zone__phase-chip"
                    />
                  </div>
                  <ul className="tv-zone__head-pills" aria-label="Game status chips">
                    <li>
                      <GameTopChip
                        label={`DAY ${view.day}`}
                        ariaLabel={`Ден ${view.day}`}
                        tone="neutral"
                        className="tv-zone__head-chip"
                      />
                    </li>
                  </ul>
                  <div className="tv-zone__head-actions">
                    <span className="tv-zone__live-badge">LIVE</span>
                    <TopUtilityButton
                      icon="save"
                      ariaLabel="Опресни записаното състояние"
                      title="Опресни записаното състояние"
                      disabled={blocked || overlay}
                      onClick={() => void client.refresh().catch(() => undefined)}
                    />
                  </div>
                </div>
                <TvZoneViewport
                  occupancyChip={{
                    label: `${view.activeActorIds.length} / ${session.cast.length}`,
                    ariaLabel: `${view.activeActorIds.length} участници в къщата`,
                  }}
                >
                  <div className="tv-zone__message-stage live-preview-message-stage">
                    <span className="live-preview-tv-brand">THE BIG EYE</span>
                    <p className="tv-zone__now">{stage.broadcast ?? stage.text}</p>
                    {stage.broadcast && <p className="live-preview-tv-hint">{stage.text}</p>}
                    {view.socialWindow.status === 'OPEN' && (
                      <button
                        type="button"
                        className="live-preview-tv-link"
                        onClick={() => openSocial()}
                        disabled={blocked}
                      >
                        Отвори Social
                      </button>
                    )}
                  </div>
                </TvZoneViewport>
              </section>
              {(state.error || state.pending || state.busy) && (
                <div
                  className={`live-preview-status ${state.error ? 'live-preview-status--error' : ''}`}
                  role={state.error ? 'alert' : 'status'}
                >
                  <span>
                    {state.busy
                      ? state.pending?.kind === 'chat'
                        ? 'Изчакваме AI отговора…'
                        : 'Записваме решението…'
                      : state.error}
                  </span>
                  {state.pending && !state.busy && (
                    <button
                      type="button"
                      onClick={() => void client.retry().catch(() => undefined)}
                    >
                      Провери последната заявка
                    </button>
                  )}
                </div>
              )}
              <HouseguestGrid
                houseguests={players.map((player) => ({
                  id: player.id,
                  name: player.name,
                  avatarUrl: player.avatar,
                  isYou: player.id === view.player.id,
                  isEvicted: player.status === 'evicted',
                  statuses: player.status,
                  onClick:
                    !blocked && npcIds.includes(player.id)
                      ? () => openSocial(player.id)
                      : undefined,
                }))}
                gridSize={session.cast.length}
                placeholderCount={0}
                headerMode="persistent"
                rosterMode="scroll"
                occupancyLabel={`${view.activeActorIds.length} / ${session.cast.length}`}
                showRosterLogLauncher
                onOpenGameLog={() => setInfo('log')}
                showNames
              />
              <GameControlDock
                onChatClick={() => openSocial()}
                onPrimaryActionClick={() => setStageOpen(true)}
                onHomeClick={() => setInfo('home')}
                onMoreClick={(destination) =>
                  destination === 'settings' ? openSettings() : setInfo('unavailable')
                }
                primaryLabel={stage.action}
                primaryDisabled={blocked}
                socialDisabled={blocked || npcIds.length === 0}
                primaryPulse={!blocked && !overlay}
                chatBadgeCount={0}
                incomingRequestsDisabled
                publicMeterDisabled
                confessionalDisabled
                navigationDisabled={overlay || state.busy}
              />
            </div>
          </main>
          <LiveSocialPanel
            key={view.seasonId}
            open={socialOpen}
            onClose={() => setSocialOpen(false)}
            players={players}
            humanPlayerId={view.player.id}
            resources={view.player.resources}
            day={view.day}
            actionsAvailable={
              view.socialWindow.status === 'OPEN' && view.activeActorIds.includes(view.player.id)
            }
            selectedTargetId={selectedTargetId}
            onTargetChange={setTargetId}
            chat={session.chat}
            busy={state.busy}
            pendingRetry={Boolean(state.pending) && !state.busy}
            error={state.error ?? undefined}
            onSend={(text) => client.send(selectedTargetId, text)}
            onRetry={() => client.retry()}
            onOpenSettings={openSettings}
            onAction={(actionId) => client.command('act', { actionId, targetId: selectedTargetId })}
          />
          {settingsOpen && (
            <LivePreviewSettings
              session={session}
              busy={blocked}
              error={state.error}
              notice={state.notice}
              onClose={() => setSettingsOpen(false)}
              onConfigure={(key, provider) => client.configure(key, provider)}
              onNewSeason={(scenario) => client.newSeason(scenario)}
            />
          )}
          {stageOpen && !blocked && (
            <LivePreviewStage
              session={session}
              players={players}
              onClose={() => setStageOpen(false)}
              onSocial={() => openSocial()}
              onSettings={openSettings}
              onCommand={command}
            />
          )}
          {info && (
            <PreviewSheet
              title={info === 'log' ? 'House Feed' : 'THE BIG EYE · LIVE'}
              onClose={() => setInfo(null)}
            >
              {info === 'log' ? (
                <>
                  {publicPreviewBroadcasts(session).length ? (
                    publicPreviewBroadcasts(session).map((event) => (
                      <p key={event.id}>{event.text}</p>
                    ))
                  ) : (
                    <p>
                      Първият социален прозорец е отворен. Избери участник, за да започнете
                      разговор.
                    </p>
                  )}
                  {view.voting?.voteSummary && <p>{view.voting.voteSummary.text}</p>}
                </>
              ) : (
                <>
                  <p className="live-preview-lead">
                    Локален тест на LIVE режима в интерфейса на играта.
                  </p>
                  <p>
                    Отвори Social или избери портрет за свободен разговор. Play продължава Ден 1
                    през номинациите, Safety и елиминацията.
                  </p>
                  <p>
                    Свободният чат изисква AI връзка. За този етап игровите обещания и действия се
                    записват с изричните бутони в Social.
                  </p>
                  {info === 'unavailable' && (
                    <p>
                      Профили, класация, магазин и другите онлайн услуги не са свързани към този
                      локален тест.
                    </p>
                  )}
                  <button type="button" className="live-preview-button" onClick={openSettings}>
                    Настройки на локалния тест
                  </button>
                </>
              )}
            </PreviewSheet>
          )}
        </div>
      </MemoryRouter>
    </Provider>
  )
}

export default function LivePreviewApp({ client }: { client: LivePreviewClient }) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot)
  useEffect(() => {
    void client.refresh().catch(() => undefined)
  }, [client])
  if (!state.session) {
    return (
      <div className="app-shell live-preview-app">
        <main className="live-preview-loading">
          <span className="live-preview-tv-brand">THE BIG EYE · LIVE</span>
          <h1>{state.error ? 'Локалният тест не е достъпен' : 'Влизаш в къщата…'}</h1>
          {state.error ? (
            <>
              <p role="alert">{state.error}</p>
              <button
                type="button"
                className="live-preview-button"
                onClick={() => void client.refresh().catch(() => undefined)}
              >
                Опитай отново
              </button>
            </>
          ) : (
            <span className="live-preview-spinner" role="status" aria-label="Зареждане" />
          )}
        </main>
      </div>
    )
  }
  return (
    <LivePreviewGame
      key={state.session.view.seasonId}
      client={client}
      state={state}
      session={state.session}
    />
  )
}
