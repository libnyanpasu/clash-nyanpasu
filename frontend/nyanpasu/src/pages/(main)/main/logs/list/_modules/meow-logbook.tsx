import { useState } from 'react'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { useMeowLogbook, type MeowCore } from '@nyanpasu/query'
import type { MeowLogbookEntry } from '@nyanpasu/rpc/types'
import { useDataPageBottomInset } from '../../../_modules/data-page'
import {
  LogErrorState,
  logPanelVariants,
  LogRecord,
  useSlowLoading,
} from './log-viewer'
import { useRegisterLogsChrome } from './logs-chrome'
import { LogsPageTitle } from './logs-layout'

// The API accepts a category prefix, so new events in these categories are included.
const eventCategories = [
  'engine',
  'config',
  'subscription',
  'proxy-provider',
  'rule-provider',
  'geodata',
  'listener',
  'network',
  'dialer-proxy',
  'logbook',
] as const

export default function MeowLogbook({ core }: { core: MeowCore }) {
  const [kind, setKind] = useState('all')
  const [history, setHistory] = useState<number[]>([])
  const before = history.at(-1) ?? null
  const logbook = useMeowLogbook(core, {
    before,
    kind: kind === 'all' ? null : kind,
  })
  const page = logbook.data
  const cursor =
    page?.enabled && page.more ? page.entries.at(-1)?.id : undefined
  const unavailable = logbook.isError
    ? m.logs_logbook_unavailable()
    : page === null
      ? m.logs_logbook_unsupported()
      : page?.enabled === false
        ? m.logs_logbook_disabled()
        : undefined
  const slowLoading = useSlowLoading(logbook.isPending)

  const selectKind = (next: string) => {
    setKind(next)
    setHistory([])
  }

  const kindName = kind === 'all' ? m.logs_logbook_all_events() : kind

  useRegisterLogsChrome({
    searchPlaceholder: '',
    loading: slowLoading,
    loadingMessage: slowLoading ? m.logs_loading() : undefined,
    searchError: null,
    tools: {
      kind: 'logbook',
      eventKind: kind,
      categories: eventCategories,
      canNewer: before !== null,
      canOlder: cursor !== undefined && !logbook.isError,
      onEventKindChange: selectKind,
      onNewer: () => setHistory((previous) => previous.slice(0, -1)),
      onOlder: () => {
        if (cursor !== undefined) {
          setHistory((previous) => [...previous, cursor])
        }
      },
    },
    follow: null,
    clear: {
      disabled: true,
      label: m.logs_clear_display(),
      onClick: () => {},
    },
    filtered: kind !== 'all',
    detail: kindName,
  })

  const status = logbook.isPending ? (
    slowLoading ? (
      <p className="text-on-surface-variant p-4 text-sm" role="status">
        {m.logs_loading()}
      </p>
    ) : null
  ) : unavailable ? (
    <LogErrorState
      title={m.logs_source_unavailable_title()}
      message={unavailable}
      retrying={logbook.isFetching}
      onRetry={logbook.isError ? () => logbook.refetch() : undefined}
    />
  ) : (
    <EmptyState
      className="py-16"
      message={kind === 'all' ? m.logs_empty_message() : m.logs_no_match()}
    />
  )

  return (
    <div className={logPanelVariants()} data-slot="meow-logbook">
      {page?.entries.length && !unavailable ? (
        <LogbookRows key={`${kind}:${before}`} entries={page.entries} />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <LogsPageTitle />
          {status}
        </ScrollArea>
      )}
    </div>
  )
}

function LogbookRows({ entries }: { entries: MeowLogbookEntry[] }) {
  const paddingBottom = useDataPageBottomInset()

  return (
    <ScrollArea className="min-h-0 flex-1">
      <LogsPageTitle />
      <div style={{ paddingBottom }}>
        {entries.map((entry) => (
          <LogRecord
            key={entry.id}
            time={new Date(entry.last ?? entry.time).toLocaleString()}
            level={entry.level}
            target={[
              entry.kind,
              entry.subject,
              entry.count > 1 && `×${entry.count}`,
            ]
              .filter(Boolean)
              .join(' · ')}
            message={entry.message}
            raw={entry}
            search=""
          />
        ))}
      </div>
    </ScrollArea>
  )
}
