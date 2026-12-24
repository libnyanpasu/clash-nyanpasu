import type { ActivityState, Change, Notice, Task, TaskData } from './types'

export const SIMULATION_PREFIX = 'debug.activity.'

export const initialActivity: ActivityState = {
  notices: [],
  tasks: [],
  open: false,
}
const rank = { error: 2, warning: 1, info: 0, success: 0 }
export const attention = (n: Notice) =>
  n.state === 'active' && rank[n.severity] > 0
export const selectAttentionCount = (state: ActivityState) =>
  state.notices.filter(attention).length
export const pending = (task: TaskData) =>
  task.status === 'running' || task.status === 'queued'
export const selectPanelTasks = (state: ActivityState, now: number) =>
  state.tasks.filter(
    (t) =>
      !t.parentId &&
      now - t.startedAt >= 1000 &&
      (pending(t) ||
        (t.status === 'succeeded' &&
          t.updatedAt - t.startedAt >= 1000 &&
          now - t.updatedAt < 2000)),
  )

export const selectRunningTasks = (state: ActivityState, now: number) =>
  selectPanelTasks(state, now).filter((t) => t.status === 'running')

export function selectHistory(state: ActivityState, now: number) {
  const reserved = new Set(selectPanelTasks(state, now).map((t) => t.id))
  for (const n of state.notices)
    if (attention(n)) reserved.add(n.linkedTask ?? n.key)
  return [
    ...state.notices.filter((n) => !attention(n)),
    ...state.tasks.filter(
      (t) => !t.parentId && !pending(t) && !reserved.has(t.id),
    ),
  ]
}

export const clearable = (item: Notice | Task) =>
  !('persistent' in item && item.persistent)

export function groupNotices(notices: Notice[]) {
  return [...Map.groupBy(notices, (n) => n.groupKey ?? n.key).values()]
}

export function selectOverlay(state: ActivityState, max: number) {
  const groups = groupNotices(
    state.open
      ? []
      : state.notices
          .filter(
            (n) => !n.silent && !n.dismissedRevision && n.state !== 'history',
          )
          .sort(
            (a, b) =>
              rank[b.severity] - rank[a.severity] || b.updatedAt - a.updatedAt,
          ),
  )
  return {
    cards: groups.slice(0, max),
    overflow: Math.max(0, groups.length - max),
  }
}

function updateTask(tasks: Task[], data: TaskData, now: number): Task[] {
  const previous = tasks.find((t) => t.id === data.id)
  const fresh = !previous || (!pending(previous) && pending(data))
  const task = {
    ...data,
    startedAt: fresh ? now : previous.startedAt,
    updatedAt: now,
  }
  let next = [
    task,
    ...tasks.filter(
      (t) => t.id !== data.id && !(fresh && t.parentId === data.id),
    ),
  ]
  if (!data.parentId) return next
  const parent = next.find((t) => t.id === data.parentId)
  if (!parent) return next
  const children = next.filter((t) => t.parentId === parent.id)
  const failed = children.filter((t) => t.status === 'failed').length
  const done = children.filter((t) => t.status === 'succeeded').length
  const total = parent.progress?.total ?? children.length
  const complete = done + failed === total
  const status = failed ? 'failed' : 'succeeded'
  next = next.map((t) =>
    t === parent
      ? {
          ...parent,
          status: complete ? status : 'running',
          progress: { done, total, failed },
          updatedAt: now,
          seen: false,
        }
      : t,
  )
  return next
}

function reduce(
  state: ActivityState,
  change: Change,
  now: number,
  hidden: boolean,
): ActivityState {
  const { notices, tasks } = state
  switch (change.type) {
    case 'upsert': {
      const n = change.notice
      const old = notices.find((item) => item.key === n.key)
      const revision = (old?.revision ?? 0) + 1
      const muted = state.open || (hidden && rank[n.severity] === 0)
      const keep =
        old?.dismissedRevision &&
        old.state === 'active' &&
        old.busy === n.busy &&
        rank[n.severity] <= rank[old.severity]
      const notice: Notice = {
        ...n,
        count:
          n.count ?? (old?.count ?? 0) + (change.increment || !old ? 1 : 0),
        state: n.silent ? 'history' : 'active',
        revision,
        firstAt: old?.firstAt ?? now,
        updatedAt: now,
        seenRevision: old?.seenRevision ?? 0,
        dismissedRevision: muted || keep ? revision : undefined,
      }
      return {
        ...state,
        notices: [notice, ...notices.filter((item) => item !== old)],
      }
    }
    case 'resolve':
    case 'remove':
    case 'dismiss':
      return {
        ...state,
        notices: notices.map((n): Notice => {
          if (n.key !== change.key) return n
          if (change.type === 'dismiss')
            return { ...n, dismissedRevision: n.revision }
          if (n.state !== 'active' && !(change.type === 'remove' && n.silent))
            return n
          if (change.type === 'remove')
            return {
              ...n,
              state: 'history',
              persistent: false,
              silent: false,
              actions: [],
              busy: false,
            }
          const revision = n.revision + 1
          return {
            ...n,
            state: 'resolved',
            severity: 'success',
            title: change.title,
            body: change.body,
            actions: [],
            busy: false,
            persistent: false,
            updatedAt: now,
            revision,
            dismissedRevision:
              hidden || state.open || n.dismissedRevision
                ? revision
                : undefined,
          }
        }),
      }
    case 'task': {
      const next = { ...state, tasks: updateTask(tasks, change.task, now) }
      const parent = change.task.parentId
      if (
        parent &&
        next.tasks.some((t) => t.id === parent && t.status === 'succeeded')
      )
        return reduce(next, { type: 'remove', key: parent }, now, hidden)
      return next
    }
    case 'finish': {
      const task = tasks.find((t) => t.id === change.id && pending(t))
      return task
        ? {
            ...state,
            tasks: updateTask(
              tasks,
              { ...task, status: change.status, action: undefined },
              now,
            ),
          }
        : state
    }
    case 'panel':
    case 'read': {
      if (change.type === 'panel' && !change.open)
        return { ...state, open: false, target: undefined }
      return {
        open: change.type === 'panel' || state.open,
        target: change.type === 'panel' ? change.target : state.target,
        notices: notices.map((n) => ({
          ...n,
          seenRevision: n.revision,
          dismissedRevision: n.revision,
        })),
        tasks: tasks.map((t) => ({ ...t, seen: true })),
      }
    }
    case 'resetSimulation':
      return {
        ...state,
        notices: notices.filter((n) => !n.key.startsWith(SIMULATION_PREFIX)),
        tasks: tasks.filter((t) => !t.id.startsWith(SIMULATION_PREFIX)),
      }
    case 'clear': {
      if (change.selection) {
        const removed = localSelection(state, change.selection)
        return excludeHistory(
          state,
          new Set([...removed.tasks, ...removed.notices]),
        )
      }
      const items = selectHistory(state, now).filter(clearable)
      return excludeHistory(state, new Set(items))
    }
    case 'restore':
      return {
        ...state,
        notices: [
          ...notices,
          ...change.snapshot.notices.filter(
            (n) => !notices.some((x) => x.key === n.key),
          ),
        ],
        tasks: [
          ...tasks,
          ...change.snapshot.tasks.filter(
            (t) => !tasks.some((x) => x.id === t.id || x.id === t.parentId),
          ),
        ],
      }
  }
}
export function activityReducer(
  state: ActivityState,
  change: Change,
  now: number,
  hidden = false,
) {
  const next = reduce(state, change, now, hidden)
  const history = selectHistory(next, now).filter(clearable)
  if (history.length <= 100) return next
  return excludeHistory(
    next,
    new Set(history.sort((a, b) => b.updatedAt - a.updatedAt).slice(100)),
  )
}

function excludeHistory(state: ActivityState, removed: Set<Notice | Task>) {
  const ids = new Set(
    state.tasks.filter((t) => removed.has(t)).map((t) => t.id),
  )
  return {
    ...state,
    notices: state.notices.filter((n) => !removed.has(n)),
    tasks: state.tasks.filter((t) => !ids.has(t.parentId ?? t.id)),
  }
}

/** Freeze exactly the clearable roots plus their children, excluding rows that
 * changed while the dismissal animation or the server request was pending. */
export function localSelection(
  state: ActivityState,
  selected: ActivityState,
  prefix = '',
) {
  const notices = state.notices.filter((n) =>
    selected.notices.some(
      (old) =>
        old.key === prefix + n.key &&
        old.revision === n.revision &&
        old.updatedAt === n.updatedAt,
    ),
  )
  const tasks = state.tasks.filter((t) =>
    selected.tasks.some(
      (old) =>
        old.id === prefix + t.id &&
        old.updatedAt === t.updatedAt &&
        old.status === t.status,
    ),
  )
  return { notices, tasks, open: false }
}

export function freezeLocal(state: ActivityState, now: number) {
  const roots = new Set(selectHistory(state, now).filter(clearable))
  const ids = new Set(state.tasks.filter((t) => roots.has(t)).map((t) => t.id))
  return {
    notices: state.notices.filter((n) => roots.has(n)),
    tasks: state.tasks.filter((t) => ids.has(t.parentId ?? t.id)),
    open: false,
  }
}
