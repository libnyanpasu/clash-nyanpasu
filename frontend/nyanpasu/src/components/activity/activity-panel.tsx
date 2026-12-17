import Close from '~icons/material-symbols/close-rounded'
import { useState, type ReactNode } from 'react'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatBytes } from '@/utils/format-bytes'
import {
  BadgeDot,
  Button,
  FilterChip,
  LinearProgress,
  useSnackbar,
} from '@nyanpasu/ui'
import { ActivityAction } from './activity-action'
import { translate } from './activity-messages'
import { useActivity, usePublish } from './activity-provider'
import {
  attention,
  clearable as canClear,
  pending,
  selectHistory,
} from './activity-reducer'
import type { Notice, Source, Task } from './types'

const filters = {
  all: m.activity_all,
  core: m.activity_core,
  profile: m.activity_profile,
  update: m.activity_update,
  sync: m.activity_sync,
  service: m.activity_service,
}
const statuses = {
  running: m.activity_running,
  queued: m.activity_running,
  failed: m.activity_failed,
  succeeded: m.activity_done,
  cancelled: m.activity_cancelled,
}

function TaskRow({ task }: { task: Task }) {
  const { tasks, target } = useActivity()
  const children = tasks.filter((t) => t.parentId === task.id)
  const p = task.progress
  const format = p?.bytes ? formatBytes : String
  const title = translate(task.title)
  const label = <span className="text-sm font-medium">{title}</span>
  return (
    <div data-slot="activity-task" className="grid gap-1 py-2">
      {children.length === 0 ? (
        label
      ) : (
        <details
          open={target === task.id}
          ref={(node) => {
            if (node && target === task.id)
              node.scrollIntoView({ block: 'nearest' })
          }}
        >
          <summary className="cursor-pointer">{label}</summary>
          <div className="border-outline-variant border-s ps-3">
            {children.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </div>
        </details>
      )}
      <div className="text-on-surface-variant flex flex-wrap items-center gap-2 text-xs tabular-nums">
        {!task.seen && !pending(task) && <BadgeDot variant="primary" />}
        {statuses[task.status]()}
        {p && (
          <span>
            {format(p.done)} / {format(p.total)}
          </span>
        )}
        {!!p?.rate && <span>{formatBytes(p.rate)}/s</span>}
        {!!p?.failed && (
          <span className="text-error">
            {m.activity_failed()} · {p.failed}
          </span>
        )}
        {task.action && <ActivityAction action={task.action} />}
      </div>
      {pending(task) && (
        <LinearProgress
          aria-label={title}
          indeterminate={!p?.total}
          value={p?.total ? (100 * p.done) / p.total : 0}
        />
      )}
    </div>
  )
}
function EventRow({ notice }: { notice: Notice }) {
  const batch = useActivity().tasks.find(
    (t) => t.id === notice.key && !t.parentId,
  )
  if (batch && attention(notice)) return <TaskRow task={batch} />
  return (
    <div data-slot="activity-event" className="py-2 text-sm">
      <div className="flex items-center gap-2">
        {notice.seenRevision < notice.revision && (
          <BadgeDot variant="primary" />
        )}
        <span className="flex-1 font-medium">
          {translate(notice.title)} {notice.count > 1 && '×' + notice.count}
        </span>
        <time className="text-on-surface-variant text-xs">
          {new Date(notice.updatedAt).toLocaleTimeString(getLocale(), {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
      </div>
      {notice.body && (
        <p className="text-on-surface-variant text-xs">
          {translate(notice.body)}
        </p>
      )}
      <div className="flex flex-wrap justify-end">
        {notice.actions?.map((action) => (
          <ActivityAction key={action.kind} notice={notice} action={action} />
        ))}
      </div>
    </div>
  )
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-slot="activity-section" className="mb-4">
      <h3 className="text-primary text-sm font-semibold">{title}</h3>
      <div className="divide-outline-variant/50 divide-y">{children}</div>
    </section>
  )
}
export function ActivityPanel({ running }: { running: Task[] }) {
  const state = useActivity()
  const publish = usePublish()
  const { enqueue } = useSnackbar()
  const [filter, setFilter] = useState('all')
  const match = ({ source }: { source: Source }) =>
    filter === 'all' || filter === source
  const needs = state.notices.filter(attention).filter(match)
  const active = running
    .filter(match)
    .filter((t) => !needs.some((n) => n.key === t.id))
  const history = selectHistory(state, Date.now()).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  )
  const days = Object.groupBy(history.filter(match), (item) =>
    new Date(item.updatedAt).toLocaleDateString(getLocale()),
  )
  const close = () => publish({ type: 'panel', open: false })
  const clearable = history.filter(canClear).length
  const clear = () => {
    publish({ type: 'clear' })
    close()
    enqueue({
      message: m.activity_cleared({
        count: clearable,
      }),
      actionLabel: m.activity_undo(),
      onAction: () => publish({ type: 'restore', snapshot: state }),
    })
  }
  return (
    <div
      data-slot="activity-panel"
      className="text-on-surface flex min-h-0 flex-1 flex-col gap-3 p-4"
    >
      <header className="flex items-center gap-2">
        <h2 className="flex-1 text-xl font-medium">{m.activity_title()}</h2>
        <Button
          size="xs"
          variant="basic"
          onClick={() => publish({ type: 'read' })}
        >
          {m.activity_read()}
        </Button>
        <Button
          size="xs"
          icon
          variant="basic"
          aria-label={m.common_close()}
          onClick={close}
        >
          <Close />
        </Button>
      </header>
      <div className="flex shrink-0 flex-wrap gap-1">
        {Object.entries(filters).map(([id, label]) => (
          <FilterChip
            className="px-2 text-xs"
            key={id}
            pressed={filter === id}
            onPressedChange={() => setFilter(id)}
          >
            {label()}
          </FilterChip>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto wrap-anywhere">
        {needs.length > 0 && (
          <Section title={m.activity_attention()}>
            {needs.map((n) => (
              <EventRow key={n.key} notice={n} />
            ))}
          </Section>
        )}
        {active.length > 0 && (
          <Section title={m.activity_running()}>
            {active.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </Section>
        )}
        {Object.entries(days).map(([date, items]) => (
          <Section key={date} title={m.activity_history() + ' · ' + date}>
            {items?.map((item) =>
              'id' in item ? (
                <TaskRow key={item.id} task={item} />
              ) : (
                <EventRow key={item.key} notice={item} />
              ),
            )}
          </Section>
        ))}
        {!needs.length && !active.length && !Object.keys(days).length && (
          <p className="text-on-surface-variant py-12 text-center text-sm">
            {m.activity_empty()}
          </p>
        )}
      </div>
      {clearable > 0 && (
        <Button variant="basic" size="sm" onClick={clear}>
          {m.activity_clear()}
        </Button>
      )}
    </div>
  )
}
