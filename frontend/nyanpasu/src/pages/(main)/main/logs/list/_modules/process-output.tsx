import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import { Button } from '@nyanpasu/ui/button'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import type { LogFileInfo } from '@nyanpasu/rpc/types'
import { Route as LogsRoute } from '../../route'

export function ProcessGuide() {
  const navigate = LogsRoute.useNavigate()

  return (
    <section
      data-slot="process-guide"
      className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large mx-auto mt-6 flex max-w-lg flex-col items-start gap-3 p-5"
    >
      <TerminalRounded className="text-primary size-7" aria-hidden />
      <strong className="text-on-surface text-base">
        {m.logs_process_guide()}
      </strong>
      <p className="text-on-surface-variant text-sm">{m.logs_process_help()}</p>
      <Button
        variant="flat"
        onClick={() =>
          navigate({
            to: '/main/logs/list',
            search: { source: 'core', view: 'process' },
            state: keepReturn,
          })
        }
      >
        {m.logs_process_view()}
      </Button>
    </section>
  )
}

export function formatLogFileMeta(file: LogFileInfo) {
  const time = file.modified_ms
    ? new Date(Number(file.modified_ms)).toLocaleString()
    : null
  const size = file.bytes ? formatBytes(file.bytes) : null

  return [time, size].filter(Boolean).join(' · ')
}

export function processFileLabel(file: LogFileInfo) {
  return [file.name, formatLogFileMeta(file)].filter(Boolean).join(' · ')
}
