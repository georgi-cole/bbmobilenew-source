import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../../i18n/I18nContext'
import { useAppSelector } from '../../store/hooks'
import { persistCompetitionCheckpoint, store } from '../../store/store'
import {
  canRecoverMissingOpening,
  hasKeptOpeningSeason,
  keepOpeningSeason,
  openingRecoveryIdentity,
  recoverMissingOpening,
  restoreOpeningRecoveryBackup,
  saveRecoveredOpening,
  type OpeningRecoveryResult,
} from './openingRecovery'
import './openingRecovery.css'

const copy = {
  en: {
    title: 'Restore the first-season opening',
    body: 'The cinematic opening is missing from this unplayed first season. Start its story again with Lia, Finn and Rae, followed by the guided tour. Your profile and purchases will stay, and a copy of the current season will be kept.',
    start: 'Start the opening',
    keep: 'Keep this season',
    saving: 'Saving…',
    retry: 'Retry save',
    restore: 'Restore previous state',
    error:
      'The change could not be saved. Your original season is still backed up. Retry saving or restore it before continuing.',
    backup: 'The original season could not be backed up. Nothing has been changed. Please retry.',
    changed: 'The active season changed. Return to this season before trying again.',
  },
  bg: {
    title: 'Възстановяване на интрото',
    body: 'Кинематографичното интро липсва в този още неизигран първи сезон. Започни историята му отначало с Лия, Фин и Рей и последващата обиколка. Профилът и покупките ти се запазват, както и копие на текущия сезон.',
    start: 'Започни интрото',
    keep: 'Запази този сезон',
    saving: 'Запазване…',
    retry: 'Опитай запазване отново',
    restore: 'Върни предишното състояние',
    error:
      'Промяната не можа да се запази. Има копие на оригиналния сезон. Опитай отново или го възстанови, преди да продължиш.',
    backup: 'Не успяхме да запазим копие на оригиналния сезон. Нищо не е променено. Опитай отново.',
    changed: 'Активният сезон се промени. Върни се в този сезон, преди да опиташ отново.',
  },
  fr: {
    title: 'Restaurer l’ouverture de la première saison',
    body: 'L’introduction cinématique manque à cette première saison encore non jouée. Recommence son histoire avec Lia, Finn et Rae, puis la visite guidée. Ton profil et tes achats seront conservés, ainsi qu’une copie de la saison actuelle.',
    start: 'Lancer l’introduction',
    keep: 'Garder cette saison',
    saving: 'Enregistrement…',
    retry: 'Réessayer l’enregistrement',
    restore: 'Restaurer l’état précédent',
    error:
      'La modification n’a pas pu être enregistrée. Une copie de la saison originale est conservée. Réessaie ou restaure-la avant de continuer.',
    backup: 'La saison originale n’a pas pu être sauvegardée. Rien n’a été modifié. Réessaie.',
    changed: 'La saison active a changé. Reviens à cette saison avant de réessayer.',
  },
}

type Status = 'idle' | 'saving' | OpeningRecoveryResult | 'restore-failed'

/** Hold the film until its repaired initial checkpoint is durable. */
export default function MissingOpeningRecovery({ children }: { children: ReactNode }) {
  const eligible = useAppSelector(canRecoverMissingOpening)
  const profileId = useAppSelector((state) => state.profiles.activeProfileId)
  const gameId = useAppSelector((state) => state.game.gameId)
  const [keptGameId, setKeptGameId] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>('idle')
  const [pendingSave, setPendingSave] = useState(false)
  const identityRef = useRef(openingRecoveryIdentity(store.getState()))
  const dialog = useRef<HTMLDialogElement>(null)
  const { language } = useI18n()
  const words = copy[language === 'bg-BG' ? 'bg' : language === 'fr-FR' ? 'fr' : 'en']
  const identity = profileId ? { profileId, gameId } : null
  const visible =
    status !== 'saved' &&
    (pendingSave ||
      (eligible && identity && keptGameId !== gameId && !hasKeptOpeningSeason(identity)))
  const busy = status === 'saving'

  useEffect(() => {
    if (!visible || !dialog.current) return
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [visible])

  async function keep() {
    if (busy || pendingSave || !identity) return
    setKeptGameId(gameId)
    try {
      await keepOpeningSeason(identity)
    } catch {
      // Keep playing this visit even if the dismissal preference cannot be saved.
    }
  }

  async function restore() {
    const expected = identityRef.current
    if (busy || !expected) return
    setStatus('saving')
    try {
      const restored = await restoreOpeningRecoveryBackup(
        store,
        expected,
        persistCompetitionCheckpoint
      )
      if (!restored) {
        setStatus('restore-failed')
        return
      }
      await keepOpeningSeason(expected)
      setPendingSave(false)
      setKeptGameId(expected.gameId)
      setStatus('idle')
    } catch {
      setStatus('restore-failed')
    }
  }

  async function start() {
    if (busy || !identity) return
    if (status === 'restore-failed') {
      await restore()
      return
    }
    identityRef.current = identity
    setStatus('saving')
    setPendingSave(true)
    try {
      const result = pendingSave
        ? await saveRecoveredOpening(store, identity, persistCompetitionCheckpoint)
        : await recoverMissingOpening(store, persistCompetitionCheckpoint)
      setPendingSave(result === 'save-failed' || (pendingSave && result !== 'saved'))
      setStatus(result)
    } catch {
      setPendingSave(Boolean(store.getState().game.houseWelcome))
      setStatus(store.getState().game.houseWelcome ? 'save-failed' : 'backup-failed')
    }
  }

  if (!visible) return children
  return (
    <dialog
      ref={dialog}
      className="opening-recovery"
      aria-labelledby="opening-recovery-title"
      aria-describedby="opening-recovery-description"
      onCancel={(event) => {
        event.preventDefault()
        void keep()
      }}
    >
      <h2 id="opening-recovery-title">{words.title}</h2>
      <p id="opening-recovery-description">{words.body}</p>
      {status !== 'idle' && status !== 'saving' && (
        <p role="alert">
          {status === 'backup-failed'
            ? words.backup
            : status === 'changed'
              ? words.changed
              : words.error}
        </p>
      )}
      <div className="opening-recovery__actions">
        <button
          type="button"
          className="opening-recovery__start"
          disabled={busy}
          onClick={() => void start()}
        >
          {busy ? words.saving : pendingSave ? words.retry : words.start}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void (pendingSave ? restore() : keep())}
        >
          {pendingSave ? words.restore : words.keep}
        </button>
      </div>
    </dialog>
  )
}
