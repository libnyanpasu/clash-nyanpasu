import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'

export function UsageNoticeActions({
  canAccept,
  busy,
  onDecline,
}: {
  canAccept: boolean
  busy: boolean
  onDecline: () => void
}) {
  return (
    <footer
      data-slot="usage-notice-actions"
      className="mx-auto flex w-full max-w-[520px] shrink-0 flex-col gap-2 px-4 py-2 sm:py-4"
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="basic"
          type="button"
          disabled={busy}
          onClick={onDecline}
          className="min-h-12 max-w-full whitespace-normal"
        >
          {m.first_run_notice_decline()}
        </Button>
        <Button
          variant="flat"
          type="submit"
          disabled={!canAccept || busy}
          loading={busy}
          className="min-h-12 max-w-full whitespace-normal"
        >
          {m.first_run_notice_accept()}
        </Button>
      </div>
      <p className="text-on-surface-variant text-center text-xs">
        {m.first_run_notice_close_hint()}
      </p>
    </footer>
  )
}

export function AcceptedNoticeActions({
  busy,
  onContinue,
}: {
  busy: boolean
  onContinue: () => void
}) {
  return (
    <footer
      data-slot="usage-notice-actions"
      className="mx-auto flex w-full max-w-[520px] shrink-0 flex-col items-end gap-2 px-4 py-2 sm:py-4"
    >
      <Button
        variant="flat"
        type="button"
        loading={busy}
        disabled={busy}
        onClick={onContinue}
        className="min-h-12 max-w-full whitespace-normal"
      >
        {m.first_run_notice_continue()}
      </Button>
      <p className="text-on-surface-variant w-full text-center text-xs">
        {m.first_run_notice_close_accepted_hint()}
      </p>
    </footer>
  )
}
