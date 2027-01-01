import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@nyanpasu/ui/button-group'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { useCapabilities } from '@/components/auth/capabilities'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { getRuntime, hasDesktopNativeBridge } from '@/services/runtime'
import { writeClipboardText } from '@/utils/clipboard'
import { formatBytes } from '@/utils/format-bytes'
import { useIsMobile } from '@nyanpasu/hooks'
import { useQueryApi } from '@nyanpasu/query'
import type { LogFileInfo, ProcessLogInfo } from '@nyanpasu/rpc/types'
import { FilterRadioSection } from '../../../_modules/filter-drawer'
import { Route as LogsRoute } from '../../route'
import { LogFileMenu } from './log-file-menu'

export function CoreLogViews() {
  const { view = 'live' } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()
  return (
    <ConnectedButtonGroup
      type="single"
      value={view}
      aria-label={m.logs_source_core()}
      data-slot="core-log-views"
      className="m-2 self-start"
      onValueChange={(next) => {
        if (next !== 'live' && next !== 'process') return
        navigate({
          to: '/main/logs/list',
          search: {
            source: 'core',
            view: next === 'process' ? next : undefined,
          },
          state: keepReturn,
        })
      }}
    >
      <ConnectedButtonGroupItem value="live">
        {m.logs_live()}
      </ConnectedButtonGroupItem>
      <ConnectedButtonGroupItem value="process">
        {m.logs_process()}
      </ConnectedButtonGroupItem>
    </ConnectedButtonGroup>
  )
}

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

export function StreamFilter({ compact = false }: { compact?: boolean }) {
  const { stream } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()
  const choices = [
    { value: 'all', label: m.logs_channels_all() },
    { value: 'stderr', label: 'stderr' },
    { value: 'stdout', label: 'stdout' },
  ]
  const select = (value: string) => {
    if (!value) return
    const next = value === 'stderr' || value === 'stdout' ? value : undefined
    navigate({
      to: '/main/logs/list',
      search: (previous) => ({ ...previous, stream: next }),
      state: keepReturn,
    })
  }
  if (compact)
    return (
      <FilterRadioSection
        heading={m.logs_channel()}
        choices={choices}
        value={stream ?? 'all'}
        onValueChange={select}
      />
    )
  return (
    <ConnectedButtonGroup
      type="single"
      size="xs"
      value={stream ?? 'all'}
      aria-label={m.logs_channel()}
      onValueChange={select}
    >
      {choices.map((choice) => (
        <ConnectedButtonGroupItem key={choice.value} value={choice.value}>
          {choice.label}
        </ConnectedButtonGroupItem>
      ))}
    </ConnectedButtonGroup>
  )
}

export function processFileLabel(file: LogFileInfo) {
  const time = file.modified_ms
    ? new Date(Number(file.modified_ms)).toLocaleString()
    : null
  return [file.name, time, formatBytes(file.bytes)].filter(Boolean).join(' · ')
}

function ProcessLocation({ info }: { info: ProcessLogInfo }) {
  const api = useQueryApi()
  const { canCall } = useCapabilities()
  const [error, setError] = useState(false)
  if (info.service) {
    const directory = info.directory
    return (
      <span
        className="flex min-w-0 items-center gap-1 text-xs"
        title={directory ?? undefined}
      >
        {m.logs_process_service()}
        {directory && (
          <CopyButton
            icon
            variant="basic"
            copyLabel={m.settings_storage_location_copy_path()}
            copiedLabel={m.logs_copied()}
            onCopy={async () => {
              await writeClipboardText(directory)
            }}
            onCopyError={() => setError(true)}
          />
        )}
        {error && (
          <span role="alert" className="break-all">
            {directory}
          </span>
        )}
      </span>
    )
  }
  if (!hasDesktopNativeBridge(getRuntime()) || !canCall('open_core_logs_dir'))
    return <span className="text-xs">{m.logs_process_local()}</span>
  return (
    <span className="flex items-center gap-1 text-xs">
      {m.logs_process_local()}
      <Button
        icon
        title={m.logs_process_open()}
        aria-label={m.logs_process_open()}
        onClick={async () => {
          try {
            await api.openCoreLogsDir()
            setError(false)
          } catch {
            setError(true)
          }
        }}
      >
        <FolderOpenRounded aria-hidden className="size-5" />
      </Button>
      {error && <span role="alert">{m.logs_process_open_error()}</span>}
    </span>
  )
}

export function ProcessBar({
  info,
  file,
  selectFile,
  refresh,
}: {
  info?: ProcessLogInfo
  file: string | null
  selectFile: (file: string | null) => void
  refresh: () => void
}) {
  const compact = useIsMobile()
  const [latest, ...history] = info?.files ?? []
  const { stream } = LogsRoute.useSearch()
  const current = latest?.name ?? m.logs_current_file()
  return (
    <div
      data-slot="process-bar"
      className="text-on-surface-variant flex flex-wrap items-center gap-x-2 px-1 pb-1"
    >
      <CoreLogViews />
      {!compact && (
        <>
          <StreamFilter />
          <LogFileMenu
            file={file}
            current={{
              name: current,
              label: latest
                ? [m.logs_current_file(), processFileLabel(latest)].join(' · ')
                : current,
            }}
            files={history.map((item) => ({
              id: item.id,
              name: processFileLabel(item),
            }))}
            onValueChange={selectFile}
          />
        </>
      )}
      {file && (
        <Button
          icon
          aria-label={m.logs_process_refresh()}
          title={m.logs_process_refresh()}
          onClick={refresh}
        >
          <RefreshRounded className="size-5" aria-hidden />
        </Button>
      )}
      {info && <ProcessLocation info={info} />}
      {compact && latest && (
        <span className="basis-full px-3 pb-1 text-xs">
          {[file ?? current, stream].filter(Boolean).join(' · ')}
        </span>
      )}
      {info?.service && info.supported && (
        <span className="basis-full px-3 pb-1 text-xs">
          {m.logs_process_protected()}
        </span>
      )}
    </div>
  )
}
