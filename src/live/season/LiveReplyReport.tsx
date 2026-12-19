import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ConfirmExitModal from '../../components/ConfirmExitModal/ConfirmExitModal'
import { withBackendAuthLock } from '../../services/backend/supabaseTransport'
import './LiveReplyReport.css'

type ReportStatus = 'closed' | 'confirm' | 'sending' | 'failed' | 'sign-in' | 'sent'

export default function LiveReplyReport({
  bg,
  messageId,
  reply,
  surface,
}: {
  bg: boolean
  messageId: string
  reply: string
  surface: 'social' | 'confessional'
}) {
  const [status, setStatus] = useState<ReportStatus>('closed')
  const trigger = useRef<HTMLButtonElement>(null)
  const sending = status === 'sending'
  const sent = status === 'sent'

  function close() {
    setStatus('closed')
    trigger.current?.focus({ preventScroll: true })
  }

  async function submit() {
    if (sending) return
    if (status === 'sign-in') {
      close()
      return
    }
    setStatus('sending')
    try {
      const result = await withBackendAuthLock('player_account', async (client) => {
        const { data, error: sessionError } = await client.auth.getSession()
        if (sessionError) throw sessionError
        if (!data.session || data.session.user.is_anonymous) return 'sign-in'

        const { error } = await client.from('live_chat_reports').insert({
          surface,
          message_id: messageId,
          reply_text: reply.trim().slice(0, 2000),
        })
        if (error && error.code !== '23505') throw error
        return 'sent'
      })
      setStatus(result)
      if (result === 'sent') trigger.current?.focus({ preventScroll: true })
    } catch {
      setStatus('failed')
    }
  }

  const title = bg ? 'Докладвай отговор' : 'Report reply'
  let description = bg
    ? 'Само този отговор ще бъде изпратен на екипа за преглед.'
    : 'Only this reply will be sent to the team for review.'
  if (status === 'failed') {
    description = bg
      ? 'Докладът не беше изпратен. Опитай отново.'
      : 'Your report could not be sent. Try again.'
  } else if (status === 'sign-in') {
    description = bg
      ? 'Влез в профила си от Настройки, за да изпратиш доклада.'
      : 'Sign in from Settings to send your report.'
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="live-reply-report"
        aria-haspopup={sent ? undefined : 'dialog'}
        aria-disabled={sent || undefined}
        onClick={() => {
          if (!sent) setStatus('confirm')
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {sent ? (bg ? 'Докладвано' : 'Reported') : title}
      </button>
      {status !== 'closed' &&
        !sent &&
        createPortal(
          <ConfirmExitModal
            open
            title={title}
            description={description}
            confirmLabel={
              status === 'sign-in'
                ? bg
                  ? 'Разбрах'
                  : 'OK'
                : sending
                  ? bg
                    ? 'Изпращане…'
                    : 'Sending…'
                  : bg
                    ? 'Изпрати доклад'
                    : 'Send report'
            }
            cancelLabel={bg ? 'Отказ' : 'Cancel'}
            showCancel={status !== 'sign-in'}
            busy={sending}
            onConfirm={() => void submit()}
            onCancel={close}
          />,
          document.body
        )}
    </>
  )
}
