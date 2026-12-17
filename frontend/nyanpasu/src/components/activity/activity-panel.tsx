import Check from '~icons/material-symbols/check-circle-outline-rounded'
import Close from '~icons/material-symbols/close-rounded'
import DoneAll from '~icons/material-symbols/done-all-rounded'
import Download from '~icons/material-symbols/download-rounded'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import Chevron from '~icons/material-symbols/expand-more-rounded'
import Info from '~icons/material-symbols/info-outline-rounded'
import Clock from '~icons/material-symbols/schedule-rounded'
import Warning from '~icons/material-symbols/warning-outline-rounded'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatBytes } from '@/utils/format-bytes'
import {
  BadgeDot,
  Button,
  FilterChip,
  LinearProgress,
  noticeIconVariants,
  useSnackbar,
} from '@nyanpasu/ui'
import { ActivityAction } from './activity-action'
import {
  activityTime,
  groupNames,
  sourceName,
  translate,
} from './activity-messages'
import { useActivity, usePublish } from './activity-provider'
import {
  attention,
  clearable as canClear,
  groupNotices,
  pending,
  selectHistory,
} from './activity-reducer'
import { SubscriptionRetry } from './subscription-retry'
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
  queued: m.activity_queued,
  failed: m.activity_failed,
  succeeded: m.activity_done,
  cancelled: m.activity_cancelled,
}

const icons = {
  error: ErrorIcon,
  warning: Warning,
  info: Info,
  success: Check,
  running: Download,
  queued: Clock,
  cancelled: Info,
  failed: ErrorIcon,
  succeeded: Check,
}
const tones = {
  running: 'info',
  queued: 'info',
  failed: 'error',
  succeeded: 'success',
  cancelled: 'info',
  error: 'error',
  warning: 'warning',
  info: 'info',
  success: 'success',
} as const
function StatusIcon({ status }: { status: keyof typeof icons }) {
  const Icon = icons[status]
  return (
    <span
      aria-hidden
      className={noticeIconVariants({ tone: tones[status], size: 'row' })}
    >
      <Icon className="size-4" />
    </span>
  )
}

function TargetDetails({
  id,
  label,
  children,
}: {
  id: string
  label: ReactNode
  children: ReactNode
}) {
  const { target } = useActivity()
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const element = ref.current
    if (element && target === id) {
      element.open = true
      element.scrollIntoView({ block: 'nearest' })
      element.querySelector('summary')?.focus({ preventScroll: true })
    }
  }, [id, target])
  return (
    <details ref={ref} className="group">
      <summary className="flex cursor-pointer list-none items-start gap-1">
        {label}
        <Chevron className="mt-1 size-4 shrink-0 group-open:rotate-180" />
      </summary>
      {children}
    </details>
  )
}

function TaskRow({ task }: { task: Task }) {
  const { tasks } = useActivity()
  const children = tasks
    .filter((t) => t.parentId === task.id)
    .sort((a, b) => a.startedAt - b.startedAt)
  const p = task.progress
  const title = translate(task.title)
  let result: string = statuses[task.status]()
  if (p?.bytes) result = formatBytes(p.done) + ' / ' + formatBytes(p.total)
  else if (p) result = m.activity_completed({ done: p.done, total: p.total })
  const label = (
    <div className="flex min-w-0 flex-1 items-start gap-2">
      <StatusIcon status={task.status} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-sm font-medium">
          {!task.seen && !pending(task) && <BadgeDot variant="primary" />}
          {title}
        </div>
        <div className="text-on-surface-variant flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
          <span>{result}</span>
          {!!p?.rate && pending(task) && <span>{formatBytes(p.rate)}/s</span>}
          {!!p?.failed && (
            <span className="text-error">
              {m.activity_failed()} {p.failed}
            </span>
          )}
        </div>
        {task.detail && <p className="text-error text-xs">{task.detail}</p>}
        {(pending(task) || !!p?.failed) && (
          <div className="mt-2">
            <LinearProgress
              aria-label={title}
              indeterminate={!p?.total}
              value={p?.total ? (100 * p.done) / p.total : 0}
            />
          </div>
        )}
      </div>
    </div>
  )
  return (
    <div data-slot="activity-task" className="p-3">
      {children.length > 0 ? (
        <TargetDetails id={task.id} label={label}>
          <ul className="mt-2 space-y-1 ps-4">
            {children.map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-xs">
                <StatusIcon status={t.status} />
                <div className="min-w-0 flex-1">
                  {translate(t.title)}
                  {t.detail && <p className="text-error">{t.detail}</p>}
                </div>
                {t.action && <ActivityAction action={t.action} />}
                <span className="text-on-surface-variant">
                  {statuses[t.status]()}
                </span>
              </li>
            ))}
          </ul>
        </TargetDetails>
      ) : (
        label
      )}
      {task.action && (
        <div className="flex justify-end">
          <ActivityAction action={task.action} />
        </div>
      )}
    </div>
  )
}

function EventRow({ group }: { group: Notice[] }) {
  const notice = group[0]
  const batch = useActivity().tasks.find(
    (t) => t.id === notice.key && !t.parentId,
  )
  if (batch && attention(notice)) return <TaskRow task={batch} />
  const grouped = group.length > 1
  const unread = group.some((n) => n.seenRevision < n.revision)
  const title = grouped
    ? m.activity_group({ count: group.length })
    : translate(notice.title)
  const body = grouped
    ? groupNames(group)
    : notice.body && translate(notice.body)
  const label = (
    <div className="flex min-w-0 flex-1 items-start gap-2">
      <StatusIcon status={notice.severity} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-1 text-sm">
          {unread && <BadgeDot variant="primary" />}
          <span className="min-w-0 flex-1 font-medium">{title}</span>
          {!grouped && notice.count > 1 && notice.state !== 'resolved' && (
            <span className="text-xs">×{notice.count}</span>
          )}
          <time className="text-on-surface-variant text-xs tabular-nums">
            {activityTime(notice.updatedAt)}
          </time>
        </div>
        <p className="text-on-surface-variant text-xs">
          {body || sourceName(notice.source)}
        </p>
      </div>
    </div>
  )
  return (
    <div
      data-slot="activity-event"
      className={unread ? 'p-3' : 'text-on-surface-variant p-3'}
    >
      {grouped ? (
        <TargetDetails id={notice.groupKey ?? notice.key} label={label}>
          {group.map((n) => (
            <div
              key={n.key}
              className="flex items-center justify-between gap-2 ps-9 text-xs"
            >
              <span>{n.subscription?.name ?? translate(n.title)}</span>
              {n.actions?.map((action) => (
                <ActivityAction key={action.kind} notice={n} action={action} />
              ))}
            </div>
          ))}
        </TargetDetails>
      ) : (
        label
      )}
      <div className="flex flex-wrap justify-end">
        {!grouped &&
          notice.actions?.map((action) => (
            <ActivityAction key={action.kind} notice={notice} action={action} />
          ))}
        {notice.subscription && attention(notice) && (
          <SubscriptionRetry group={group} />
        )}
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-slot="activity-section" className="mb-4">
      <h3 className="text-on-surface-variant mb-1.5 px-2 text-xs font-medium">
        {title}
      </h3>
      <div className="divide-outline-variant/50 bg-surface-container-lowest dark:bg-surface-container-high rounded-large divide-y">
        {children}
      </div>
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
  const groups = groupNotices(needs)
  const active = running
    .filter(match)
    .filter((t) => !needs.some((n) => n.key === t.id))
  const history = selectHistory(state, Date.now()).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  )
  const today = new Date().toLocaleDateString(getLocale())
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
        <h2 className="flex-1 text-lg font-medium">{m.activity_title()}</h2>
        <Button
          size="xs"
          variant="basic"
          icon
          aria-label={m.activity_read()}
          title={m.activity_read()}
          onClick={() => publish({ type: 'read' })}
        >
          <DoneAll />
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
            className="h-7 px-2 text-xs"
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
          <Section title={m.activity_attention() + ' · ' + groups.length}>
            {groups.map((group) => (
              <EventRow key={group[0].groupKey ?? group[0].key} group={group} />
            ))}
          </Section>
        )}
        {active.length > 0 && (
          <Section title={m.activity_running() + ' · ' + active.length}>
            {active.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </Section>
        )}
        {Object.entries(days).map(([date, items]) => (
          <Section
            key={date}
            title={date === today ? m.activity_today() : date}
          >
            {items?.map((item) =>
              'id' in item ? (
                <TaskRow key={item.id} task={item} />
              ) : (
                <EventRow key={item.key} group={[item]} />
              ),
            )}
          </Section>
        ))}
        {!needs.length && !active.length && !Object.keys(days).length && (
          <p className="text-on-surface-variant py-12 text-center text-sm">
            {filter === 'all' ? m.activity_empty() : m.activity_filtered()}
          </p>
        )}
      </div>
      {clearable > 0 && (
        <Button variant="basic" size="sm" onClick={clear}>
          {m.activity_clear({ count: clearable })}
        </Button>
      )}
    </div>
  )
}
