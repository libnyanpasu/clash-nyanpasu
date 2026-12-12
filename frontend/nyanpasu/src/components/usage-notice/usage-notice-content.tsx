import { m } from '@/paraglide/messages'

export function UsageNoticeContent() {
  return (
    <ol
      data-slot="usage-notice-content"
      className="rounded-large bg-surface-container-lowest text-on-surface dark:bg-surface-container list-decimal space-y-2 px-6 py-3 text-sm leading-relaxed sm:space-y-3 sm:px-8 sm:py-5"
    >
      <li>{m.first_run_notice_point_open_source()}</li>
      <li>{m.first_run_notice_point_compliance()}</li>
      <li>{m.first_run_notice_point_liability()}</li>
    </ol>
  )
}
