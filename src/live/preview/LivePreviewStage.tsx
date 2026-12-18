import PlayerAvatar from '../../components/PlayerAvatar/PlayerAvatar'
import TvDecisionModal from '../../components/TvDecisionModal/TvDecisionModal'
import TvMultiSelectModal from '../../components/TvDecisionModal/TvMultiSelectModal'
import type { Player } from '../../types'
import PreviewSheet from './PreviewSheet'
import { describePreviewStage } from './stageInfo'
import type { PreviewOperation, PreviewSession } from './types'

interface Props {
  session: PreviewSession
  players: Player[]
  onClose: () => void
  onSocial: () => void
  onSettings: () => void
  onCommand: (operation: PreviewOperation, payload?: Record<string, unknown>) => void
}

export default function LivePreviewStage({
  session,
  players,
  onClose,
  onSocial,
  onSettings,
  onCommand,
}: Props) {
  const { view } = session
  const { title, text, action } = describePreviewStage(session)
  const options = (ids: string[]) => players.filter((player) => ids.includes(player.id))
  const name = (id: string) => players.find((player) => player.id === id)?.name ?? id
  const submit = (operation: PreviewOperation, payload?: Record<string, unknown>) =>
    onCommand(operation, payload)

  if (view.nominations?.awaitingYourNominations && view.socialWindow.status !== 'OPEN') {
    return (
      <TvMultiSelectModal
        title="Твоите номинации"
        subtitle="Избери участниците, които ще се борят да останат."
        options={options(view.nominations.eligibleNomineeIds)}
        maxSelect={view.nominations.requiredNomineeCount}
        confirmLabel="Потвърди номинациите"
        stingerMessage="Изпращане на номинациите…"
        onConfirm={(nomineeIds) => submit('nominate', { nomineeIds })}
      />
    )
  }
  const choice = view.safety?.awaitingYourSafetySave
    ? { ids: view.safety.eligibleSaveTargetIds, operation: 'safetyDecision' as const, kind: 'save' }
    : view.safety?.awaitingYourReplacement
      ? {
          ids: view.safety.eligibleReplacementIds,
          operation: 'safetyDecision' as const,
          kind: 'replace',
        }
      : view.voting?.awaitingYourVote
        ? { ids: view.voting.eligibleVoteTargetIds, operation: 'vote' as const, kind: undefined }
        : null
  if (choice && view.socialWindow.status !== 'OPEN') {
    return (
      <TvDecisionModal
        title={action}
        subtitle={text}
        options={options(choice.ids)}
        confirmLabel="Потвърди"
        cancelLabel="Промени избора"
        danger={choice.operation === 'vote' || choice.kind === 'replace'}
        stingerMessage="Изпращане на решението…"
        onSelect={(targetId) =>
          submit(choice.operation, { targetId, ...(choice.kind ? { kind: choice.kind } : {}) })
        }
      />
    )
  }
  const competition = view.phase === 'pos_comp' ? view.safety?.competition : null
  const duel =
    competition?.pairs.find((pair) => pair.includes(view.player.id)) ?? competition?.pairs[0]
  let operation: PreviewOperation = 'advance'
  let payload: Record<string, unknown> = {}
  if (view.socialWindow.status === 'OPEN') operation = 'closeWindow'
  else if (view.nominations && view.phase === 'nomination_results') operation = 'beginSafety'
  else if (view.safety && view.phase === 'social_2') operation = 'beginVoting'
  else if (view.voting?.pendingEviction) {
    operation = 'confirmEviction'
    payload = { evicteeId: view.voting.pendingEviction.evicteeId }
  } else if (view.voting?.complete) operation = 'beginDayCycle'
  else if (competition) {
    operation = 'competition'
    payload = { challengeId: competition.id, kind: 'advance' }
  }

  return (
    <PreviewSheet title={title} onClose={onClose}>
      <p className="live-preview-lead">{text}</p>
      {view.socialWindow.status === 'OPEN' && (
        <p>След потвърждение този прозорец за разговори приключва.</p>
      )}
      {view.socialWindow.status === 'OPEN' &&
        view.phase === 'pos_results' &&
        view.safety?.posWinnerId &&
        view.safety.posWinnerId !== view.player.id && (
          <section>
            <h3>Поискай Safety от {name(view.safety.posWinnerId)}</h3>
            <p>Кого искаш да спаси преди церемонията?</p>
            <div className="live-preview-actions">
              {view.safety.nomineeIds.map((subjectId) => (
                <button
                  type="button"
                  key={subjectId}
                  className="live-preview-button live-preview-button--quiet"
                  onClick={() =>
                    submit('act', {
                      actionId: 'ask_use_safety',
                      targetId: view.safety?.posWinnerId,
                      subjectId,
                    })
                  }
                >
                  Поискай спасение за {name(subjectId)}
                </button>
              ))}
            </div>
          </section>
        )}
      {competition && (
        <>
          <p className="live-preview-caption">Рунд {competition.wave + 1}</p>
          <div className="live-preview-duel">
            {duel?.map((id) => {
              const player = players.find((entry) => entry.id === id)
              return player ? (
                <div key={id}>
                  <PlayerAvatar player={player} size="lg" />
                  <strong>{player.name}</strong>
                  <small>
                    {competition.lives[id]} живота · {competition.bankrolls[id]} жетона
                  </small>
                </div>
              ) : null
            })}
          </div>
          {['duel-reveal', 'showdown-reveal'].includes(competition.phase) && (
            <ul className="live-preview-results">
              {competition.results.map((result, index) => (
                <li key={index}>
                  {result.pair.map(name).join(' / ')}
                  <strong>{result.winner ? name(result.winner) : 'Равенство'}</strong>
                </li>
              ))}
            </ul>
          )}
          {competition.awaitingYourChoice && (
            <>
              <div className="live-preview-hands">
                {(
                  [
                    ['rock', 'Камък', '✊'],
                    ['paper', 'Хартия', '✋'],
                    ['scissors', 'Ножица', '✌'],
                  ] as const
                ).map(([hand, label, icon]) => (
                  <button
                    type="button"
                    key={hand}
                    className="live-preview-button"
                    onClick={() =>
                      submit('competition', { challengeId: competition.id, kind: 'choose', hand })
                    }
                  >
                    <span aria-hidden="true">{icon}</span>
                    {label}
                  </button>
                ))}
              </div>
              {competition.wagerLimits && (
                <p>Залог за този двубой: {competition.wagerLimits.min} жетона.</p>
              )}
            </>
          )}
        </>
      )}
      {view.voting?.counts && (
        <ul className="live-preview-results" aria-label="Резултати от гласуването">
          {Object.entries(view.voting.counts).map(([id, count]) => (
            <li key={id}>
              {name(id)}
              <strong>{count} гласа</strong>
            </li>
          ))}
        </ul>
      )}
      {view.dayCycle?.pulseChronicles.map((episode) => (
        <article className="live-preview-pulse" key={episode.day}>
          <span className="live-preview-caption">PULSE · ДЕН {episode.day}</span>
          <h3>{episode.title}</h3>
          {episode.paragraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
          {episode.note && <small>{episode.note}</small>}
        </article>
      ))}
      <div className="live-preview-actions">
        {view.safety?.awaitingYourSafetyDecision ? (
          <>
            <button
              type="button"
              className="live-preview-button"
              onClick={() => submit('safetyDecision', { kind: 'use', use: true })}
            >
              Използвай Safety
            </button>
            <button
              type="button"
              className="live-preview-button live-preview-button--quiet"
              onClick={() => submit('safetyDecision', { kind: 'use', use: false })}
            >
              Запази номинациите
            </button>
          </>
        ) : view.dayCycle?.complete ? (
          <button type="button" className="live-preview-button" onClick={onSettings}>
            Нов тестов сезон
          </button>
        ) : !competition?.awaitingYourChoice ? (
          <button
            type="button"
            className="live-preview-button"
            onClick={() => submit(operation, payload)}
          >
            {action}
          </button>
        ) : null}
        {view.socialWindow.status === 'OPEN' && (
          <button
            type="button"
            className="live-preview-button live-preview-button--quiet"
            onClick={onSocial}
          >
            Остани в Social
          </button>
        )}
      </div>
    </PreviewSheet>
  )
}
