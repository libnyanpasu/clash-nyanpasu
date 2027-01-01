import { useState } from 'react'
import { createPortal } from 'react-dom'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { useMeowLogbook, type MeowCore } from '@nyanpasu/query'
import type { MeowLogbookEntry } from '@nyanpasu/rpc/types'
import { Button } from '@nyanpasu/ui'
import { useDataPageBottomInset } from '../../../_modules/data-page'
import {
  FilterRadioSection,
  useFilterSlot,
} from '../../../_modules/filter-drawer'
import { logPanelVariants, LogRecord } from './log-viewer'
import { LogsLayout, LogsPageTitle } from './logs-layout'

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
]

export default function MeowLogbook({
  core,
  showFiles,
}: {
  core: MeowCore
  showFiles: boolean
}) {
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
  const selectKind = (next: string) => {
    setKind(next)
    setHistory([])
  }
  // A narrow window has the event type in the filter drawer.
  const isCompact = useIsMobile()
  const filterSlot = useFilterSlot()
  const kindName = kind === 'all' ? m.logs_logbook_all_events() : kind
  // Shown in place of the rows.
  const status = logbook.isPending ? (
    <p className="p-4 text-sm" role="status">
      {m.logs_loading()}
    </p>
  ) : unavailable ? (
    <div className="flex items-center gap-2 p-4 text-sm" role="status">
      <span>{unavailable}</span>
      {logbook.isError && (
        <Button disabled={logbook.isFetching} onClick={() => logbook.refetch()}>
          {m.logs_retry()}
        </Button>
      )}
    </div>
  ) : (
    <EmptyState
      message={kind === 'all' ? m.logs_empty_message() : m.logs_no_match()}
    />
  )

  return (
    <LogsLayout
      source="logbook"
      showLogbook
      showFiles={showFiles}
      filtered={kind !== 'all'}
      detail={kindName}
      search={
        !isCompact && (
          <Select variant="chip" value={kind} onValueChange={selectKind}>
            <SelectTrigger aria-label={m.logs_logbook_event_type()}>
              <SelectValue>{kindName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{m.logs_logbook_all_events()}</SelectItem>
              {eventCategories.map((category) => (
                <SelectItem key={category} value={category}>
                  {category}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )
      }
      actions={
        <>
          <Button
            disabled={before === null}
            onClick={() => setHistory((previous) => previous.slice(0, -1))}
          >
            {m.logs_logbook_newer()}
          </Button>
          <Button
            disabled={cursor === undefined || logbook.isError}
            onClick={() => {
              if (cursor !== undefined)
                setHistory((previous) => [...previous, cursor])
            }}
          >
            {m.logs_load_older()}
          </Button>
        </>
      }
    >
      {filterSlot &&
        createPortal(
          <FilterRadioSection
            heading={m.logs_logbook_event_type()}
            value={kind}
            choices={[
              { value: 'all', label: m.logs_logbook_all_events() },
              ...eventCategories.map((category) => ({
                value: category,
                label: category,
              })),
            ]}
            onValueChange={selectKind}
          />,
          filterSlot,
        )}

      <div className={logPanelVariants()}>
        {page?.entries.length && !unavailable ? (
          <LogbookRows key={`${kind}:${before}`} entries={page.entries} />
        ) : isCompact ? (
          // The rows' scroll area has the page title; without rows it needs
          // one of its own, which keeps the filter button on screen.
          <ScrollArea className="min-h-0 flex-1">
            <LogsPageTitle />
            {status}
          </ScrollArea>
        ) : (
          status
        )}
      </div>
    </LogsLayout>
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
