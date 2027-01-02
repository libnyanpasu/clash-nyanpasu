import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import ContentCopyRounded from '~icons/material-symbols/content-copy-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { cva } from 'class-variance-authority'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { getRuntime, hasDesktopNativeBridge } from '@/services/runtime'
import { writeClipboardText } from '@/utils/clipboard'
import { useQueryApi } from '@nyanpasu/query'
import type { LogFileInfo, ProcessLogInfo } from '@nyanpasu/rpc/types'
import { LogsDockLabel } from './logs-chrome'
import { formatLogFileMeta } from './process-output'

const logFileMenuTriggerVariants = cva([
  'text-on-surface-variant h-9 min-w-0 shrink-0 gap-1 rounded-full px-2.5 text-xs font-medium',
  '@max-[880px]/dock:px-2',
  'focus-visible:ring-primary focus-visible:ring-2',
])

const logFileMenuItemVariants = cva([
  'group h-auto min-h-12 rounded-medium [&>div]:min-w-0 [&>div]:wrap-break-word [&>span]:shrink-0',
])

export interface LogFileMenuProps {
  file: string | null
  files: readonly LogFileInfo[]
  processInfo?: ProcessLogInfo
  isProcess?: boolean
  onValueChange: (file: string | null) => void
  onRefresh?: () => void
  partial?: boolean
  malformed?: string
  truncated?: string
}

export function LogFileMenu({
  file,
  files,
  processInfo,
  isProcess = false,
  onValueChange,
  onRefresh,
  partial = false,
  malformed = '0',
  truncated = '0',
}: LogFileMenuProps) {
  const api = useQueryApi()
  const { canCall } = useCapabilities()
  const [open, setOpen] = useState(false)
  const [dirError, setDirError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current)
    }
  }, [])

  const latest = isProcess ? processInfo?.files[0] : undefined
  const rotated = isProcess ? (processInfo?.files.slice(1) ?? []) : files
  const selectedEntry = file
    ? rotated.find((entry) => entry.id === file)
    : undefined

  const triggerLabel = file
    ? (selectedEntry?.name ?? file)
    : m.logs_current_file_short()
  const triggerTitle = file
    ? (selectedEntry?.name ?? file)
    : latest
      ? `${m.logs_current_file()} · ${latest.name}`
      : m.logs_current_file()

  const locationLabel =
    isProcess && processInfo
      ? processInfo.service
        ? m.logs_process_service()
        : m.logs_process_local()
      : null
  const headerText = locationLabel
    ? `${m.logs_file_label()} · ${locationLabel}`
    : m.logs_file_label()

  const currentMeta = latest
    ? [latest.name, formatLogFileMeta(latest)].filter(Boolean).join(' · ')
    : undefined

  const canRefresh = Boolean(isProcess && file && onRefresh)
  const canOpenDir = Boolean(
    isProcess &&
    processInfo &&
    !processInfo.service &&
    hasDesktopNativeBridge(getRuntime()) &&
    canCall('open_core_logs_dir'),
  )
  const serviceDirectory =
    isProcess && processInfo?.service ? processInfo.directory : null

  const hasDiagnostics =
    partial ||
    malformed !== '0' ||
    truncated !== '0' ||
    Boolean(isProcess && processInfo?.service && processInfo.supported)
  const hasFooter =
    canRefresh || canOpenDir || Boolean(serviceDirectory) || hasDiagnostics

  const handleOpenDir = async () => {
    try {
      await api.openCoreLogsDir()
      setDirError(null)
      setOpen(false)
    } catch {
      setDirError(m.logs_process_open_error())
    }
  }

  const handleCopyDir = async () => {
    if (!serviceDirectory) return
    try {
      await writeClipboardText(serviceDirectory)
      setDirError(null)
      setCopied(true)
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setDirError(serviceDirectory)
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setDirError(null)
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="basic"
          aria-label={m.logs_file_label()}
          title={triggerTitle}
          data-slot="logs-file-trigger"
          className={logFileMenuTriggerVariants()}
        >
          <DescriptionRounded aria-hidden className="size-4.5 shrink-0" />
          <LogsDockLabel
            labelKey={triggerLabel}
            className="@max-[880px]/dock:hidden"
          >
            <span className="block max-w-28 truncate">{triggerLabel}</span>
          </LogsDockLabel>
          <ArrowDropDownRounded aria-hidden className="size-5 shrink-0" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={8}
        className="rounded-large w-80 max-w-[calc(100vw-1rem)] p-1"
        onCloseAutoFocus={(event) => {
          // This runs after the exit animation. Taking the focus back then
          // would dismiss a filter popover that was opened in the meantime.
          const focused = document.activeElement
          if (focused && focused !== document.body) event.preventDefault()
        }}
      >
        <DropdownMenuLabel className="text-on-surface-variant h-9 text-xs">
          {headerText}
        </DropdownMenuLabel>

        <DropdownMenuRadioGroup
          value={file ?? 'current'}
          onValueChange={(value) =>
            onValueChange(value === 'current' ? null : value)
          }
        >
          <DropdownMenuRadioItem
            value="current"
            className={logFileMenuItemVariants()}
          >
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm">{m.logs_current_file()}</span>
              {currentMeta && (
                <span className="text-on-surface-variant group-data-[state=checked]:text-on-primary-container/80 text-xs">
                  {currentMeta}
                </span>
              )}
            </div>
          </DropdownMenuRadioItem>

          {rotated.map((entry) => {
            const meta = formatLogFileMeta(entry)
            return (
              <DropdownMenuRadioItem
                key={entry.id}
                value={entry.id}
                className={logFileMenuItemVariants()}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm">{entry.name}</span>
                  {meta && (
                    <span className="text-on-surface-variant group-data-[state=checked]:text-on-primary-container/80 text-xs">
                      {meta}
                    </span>
                  )}
                </div>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>

        {hasFooter && <DropdownMenuSeparator />}

        {canRefresh && (
          <DropdownMenuItem onSelect={() => onRefresh?.()}>
            <RefreshRounded aria-hidden className="size-5 shrink-0" />
            <span>{m.logs_process_refresh()}</span>
          </DropdownMenuItem>
        )}

        {canOpenDir && (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault()
              handleOpenDir()
            }}
          >
            <FolderOpenRounded aria-hidden className="size-5 shrink-0" />
            <span>{m.logs_process_open()}</span>
          </DropdownMenuItem>
        )}

        {serviceDirectory && (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault()
              handleCopyDir()
            }}
          >
            {copied ? (
              <CheckRounded aria-hidden className="size-5 shrink-0" />
            ) : (
              <ContentCopyRounded aria-hidden className="size-5 shrink-0" />
            )}
            <span>
              {copied
                ? m.logs_copied()
                : m.settings_storage_location_copy_path()}
            </span>
          </DropdownMenuItem>
        )}

        {dirError && (
          <p role="alert" className="text-error px-3 py-1.5 text-xs break-all">
            {dirError}
          </p>
        )}

        {hasDiagnostics && (
          <div className="text-on-surface-variant flex flex-col gap-1 px-3 py-2 text-xs leading-relaxed">
            {partial && <p>{m.logs_partial_coverage()}</p>}
            {(malformed !== '0' || truncated !== '0') && (
              <p>
                {m.logs_parse_diagnostics({
                  malformed,
                  truncated,
                })}
              </p>
            )}
            {isProcess && processInfo?.service && processInfo.supported && (
              <p>{m.logs_process_protected()}</p>
            )}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
