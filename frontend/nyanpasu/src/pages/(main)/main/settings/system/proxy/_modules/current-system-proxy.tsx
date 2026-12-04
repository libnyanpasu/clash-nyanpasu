import CancelRounded from '~icons/material-symbols/cancel-rounded'
import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import ExpandLessRounded from '~icons/material-symbols/expand-less-rounded'
import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import NetworkPingRounded from '~icons/material-symbols/network-ping-rounded'
import { cva } from 'class-variance-authority'
import { useCallback, useId, useMemo, useState } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { message } from '@/utils/notification'
import { useSystemProxy } from '@nyanpasu/query'
import type { GetSysProxyResponse } from '@nyanpasu/rpc/types'

export const BYPASS_COLLAPSE_LIMIT = 8

type SystemProxyEndpoint = Partial<
  Pick<GetSysProxyResponse, 'host' | 'port' | 'server'>
>

const leadingIconVariants = cva(
  [
    'grid size-10 shrink-0 place-items-center rounded-full',
    'transition-colors duration-150 motion-reduce:transition-none',
    '[&_svg]:size-5',
  ],
  {
    variants: {
      enabled: {
        true: 'bg-primary-container text-on-primary-container',
        false: 'bg-surface-container-highest text-on-surface-variant',
      },
    },
    defaultVariants: {
      enabled: false,
    },
  },
)

const bypassChipVariants = cva([
  'inline-flex max-w-full items-center rounded-small px-2.5 py-1',
  'font-mono text-xs leading-4 break-all select-text',
  'bg-surface-container-highest text-on-surface',
])

export function formatSystemProxyServer(
  proxy: SystemProxyEndpoint | null | undefined,
): string | null {
  if (!proxy) {
    return null
  }

  const host = proxy.host?.trim() ?? ''
  const port = proxy.port

  if (host) {
    if (typeof port === 'number' && Number.isFinite(port) && port > 0) {
      const formattedHost =
        host.includes(':') && !host.startsWith('[') ? `[${host}]` : host

      return `${formattedHost}:${port}`
    }

    return host
  }

  const server = proxy.server?.trim() ?? ''

  if (!server || server === ':' || server === ':0') {
    return null
  }

  return server
}

export function parseSystemProxyBypass(
  bypass: string | null | undefined,
): string[] {
  if (!bypass) {
    return []
  }

  return bypass
    .split(/[;,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

function CurrentSystemProxyLoading() {
  return (
    <div
      data-slot="current-system-proxy-container"
      data-state="loading"
      aria-busy="true"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <Skeleton variant="circular" />

          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton variant="text" className="h-3.5 w-16" />
            <Skeleton variant="text" className="h-5 w-40 max-w-full" />
          </div>
        </div>

        <Skeleton variant="text" className="h-6 w-20 rounded-full" />
      </div>

      <div className="border-outline-variant/40 flex flex-col gap-2.5 border-t pt-3.5">
        <Skeleton variant="text" className="h-3.5 w-20" />

        <div className="flex flex-wrap gap-1.5">
          <Skeleton variant="text" className="rounded-small h-6 w-20" />
          <Skeleton variant="text" className="rounded-small h-6 w-14" />
          <Skeleton variant="text" className="rounded-small h-6 w-24" />
          <Skeleton variant="text" className="rounded-small h-6 w-16" />
        </div>
      </div>
    </div>
  )
}

function SystemProxyStatusBadge({ enabled }: { enabled: boolean }) {
  if (enabled) {
    return (
      <Badge
        variant="primary"
        size="md"
        data-slot="current-system-proxy-status"
        data-state="enabled"
      >
        <CheckCircleRounded aria-hidden="true" />
        <span>{m.common_enabled()}</span>
      </Badge>
    )
  }

  return (
    <Badge
      variant="neutral"
      size="md"
      data-slot="current-system-proxy-status"
      data-state="disabled"
    >
      <CancelRounded aria-hidden="true" />
      <span>{m.common_disabled()}</span>
    </Badge>
  )
}

function SystemProxyServerValue({
  serverAddress,
  onCopy,
}: {
  serverAddress: string | null
  onCopy: () => Promise<void>
}) {
  if (!serverAddress) {
    return (
      <p
        data-slot="current-system-proxy-server"
        className="text-on-surface-variant text-sm"
      >
        {m.settings_system_proxy_current_system_proxy_server_empty()}
      </p>
    )
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        data-slot="current-system-proxy-server"
        className="text-on-surface font-mono text-base font-semibold tracking-tight break-all select-text"
      >
        {serverAddress}
      </span>

      <CopyButton
        value={serverAddress}
        size="xs"
        variant="basic"
        copyLabel={m.settings_system_proxy_current_system_proxy_server_copy()}
        copiedLabel={m.settings_system_proxy_current_system_proxy_server_copied()}
        onCopy={onCopy}
        className="text-on-surface-variant hover:text-on-surface shrink-0"
        data-slot="current-system-proxy-copy-button"
      />
    </div>
  )
}

function BypassToggleButton({
  expanded,
  listId,
  onToggle,
}: {
  expanded: boolean
  listId: string
  onToggle: () => void
}) {
  if (expanded) {
    return (
      <Button
        type="button"
        variant="basic"
        size="xs"
        aria-expanded
        aria-controls={listId}
        onClick={onToggle}
        className="gap-1 px-2.5"
        data-slot="current-system-proxy-bypass-toggle"
      >
        <span>
          {m.settings_system_proxy_current_system_proxy_bypass_show_less()}
        </span>
        <ExpandLessRounded className="size-4" aria-hidden />
      </Button>
    )
  }

  return (
    <Button
      type="button"
      variant="basic"
      size="xs"
      aria-expanded={false}
      aria-controls={listId}
      onClick={onToggle}
      className="gap-1 px-2.5"
      data-slot="current-system-proxy-bypass-toggle"
    >
      <span>
        {m.settings_system_proxy_current_system_proxy_bypass_show_all()}
      </span>
      <ExpandMoreRounded className="size-4" aria-hidden />
    </Button>
  )
}

function BypassEntriesList({
  entries,
  listId,
}: {
  entries: string[]
  listId: string
}) {
  if (entries.length === 0) {
    return (
      <p
        data-slot="current-system-proxy-bypass-empty"
        className="text-on-surface-variant text-sm"
      >
        {m.settings_system_proxy_current_system_proxy_bypass_empty()}
      </p>
    )
  }

  return (
    <ul
      id={listId}
      role="list"
      data-slot="current-system-proxy-bypass-list"
      className="flex flex-wrap items-center gap-1.5"
    >
      {entries.map((entry, index) => (
        <li
          key={`${entry}-${index}`}
          data-slot="current-system-proxy-bypass-item"
          className={bypassChipVariants()}
        >
          {entry}
        </li>
      ))}
    </ul>
  )
}

function SystemProxyBypassSection({ entries }: { entries: string[] }) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()

  const canCollapse = entries.length > BYPASS_COLLAPSE_LIMIT
  const visibleEntries =
    canCollapse && !expanded ? entries.slice(0, BYPASS_COLLAPSE_LIMIT) : entries

  const handleToggle = useCallback(() => {
    setExpanded((previous) => !previous)
  }, [])

  return (
    <div
      data-slot="current-system-proxy-bypass"
      className="border-outline-variant/40 flex flex-col gap-2.5 border-t pt-3.5"
    >
      <div
        data-slot="current-system-proxy-bypass-header"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2">
          <span className="text-on-surface-variant text-xs font-medium">
            {m.settings_system_proxy_current_system_proxy_bypass_label()}
          </span>

          {entries.length > 0 && (
            <Badge
              variant="neutral"
              size="count"
              data-slot="current-system-proxy-bypass-count"
            >
              {entries.length}
            </Badge>
          )}
        </div>

        {canCollapse && (
          <BypassToggleButton
            expanded={expanded}
            listId={listId}
            onToggle={handleToggle}
          />
        )}
      </div>

      <BypassEntriesList entries={visibleEntries} listId={listId} />
    </div>
  )
}

export default function CurrentSystemProxy() {
  const { data } = useSystemProxy()

  const enabled = Boolean(data?.enable)
  const serverAddress = useMemo(() => formatSystemProxyServer(data), [data])
  const bypassEntries = useMemo(
    () => parseSystemProxyBypass(data?.bypass),
    [data?.bypass],
  )

  const handleCopyServer = useCallback(async () => {
    if (!serverAddress) {
      return
    }

    try {
      await writeClipboardText(serverAddress)
    } catch (error) {
      message(formatError(error), {
        title: 'Error',
        kind: 'error',
        error,
      })
      throw error
    }
  }, [serverAddress])

  if (data == null) {
    return <CurrentSystemProxyLoading />
  }

  return (
    <div
      data-slot="current-system-proxy-container"
      data-state={enabled ? 'enabled' : 'disabled'}
      className="flex flex-col gap-4"
    >
      <div
        data-slot="current-system-proxy-summary"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div
            data-slot="current-system-proxy-icon"
            aria-hidden="true"
            className={leadingIconVariants({ enabled })}
          >
            <NetworkPingRounded />
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-on-surface-variant text-xs font-medium">
              {m.settings_system_proxy_current_system_proxy_server_label()}
            </span>

            <SystemProxyServerValue
              serverAddress={serverAddress}
              onCopy={handleCopyServer}
            />
          </div>
        </div>

        <SystemProxyStatusBadge enabled={enabled} />
      </div>

      <SystemProxyBypassSection entries={bypassEntries} />
    </div>
  )
}
