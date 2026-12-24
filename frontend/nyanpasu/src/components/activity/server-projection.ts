import type { ProfileLookup } from '@/components/profile-label'
import type {
  ActivityAction,
  ActivityDelta_Serialize,
  ActivitySnapshot_Serialize,
  ActivitySummary,
  ActivitySummaryDelta,
  HistoryVersion,
  Notice_Serialize,
  Task_Serialize,
} from '@nyanpasu/rpc/types'
import { activityTitle, summaryAreas, taskTitle } from './server-messages'
import type { Action, ActivityState, Notice, Task } from './types'

type Snapshot = ActivitySnapshot_Serialize | ActivitySummary
type Delta = ActivityDelta_Serialize | ActivitySummaryDelta
const localKey = (key: string) => 'local/webview/' + key

/** Qualify local identifiers at the view boundary. Local producers and the
 * simulation reducer continue to address their own unqualified keys. */
export function localView(state: ActivityState): ActivityState {
  return {
    ...state,
    notices: state.notices.map((n) => ({
      ...n,
      key: localKey(n.key),
      groupKey: n.groupKey && localKey(n.groupKey),
    })),
    tasks: state.tasks.map((t) => ({
      ...t,
      id: localKey(t.id),
      parentId: t.parentId && localKey(t.parentId),
    })),
  }
}

function progressOf(progress: Task_Serialize['progress']): Task['progress'] {
  switch (progress.kind) {
    case 'indeterminate':
      return
    case 'items':
      return progress
    case 'bytes':
      return {
        bytes: true,
        done: Number(progress.done),
        total: Number(progress.total),
        rate:
          progress.per_second === null
            ? undefined
            : Number(progress.per_second),
      }
  }
}

function actionFor(
  action: ActivityAction,
  epoch: string,
  task?: Task_Serialize,
): Action[] {
  switch (action.kind) {
    case 'cancel':
    case 'retry':
      if (!task || action.task !== task.id) return []
      return [
        {
          kind: action.kind,
          request: { epoch, task_id: task.id, expected_run: task.run_ref },
        },
      ]
    case 'profile':
      return [{ kind: 'profile', id: action.profile }]
    // Opening Updates lets the user inspect the current package before installing.
    case 'install':
      return [{ kind: 'update' }]
    default:
      return [action]
  }
}

export function projectActivity(
  snapshot: Snapshot,
  profiles: ProfileLookup,
  through: string,
  live?: Delta,
): Pick<ActivityState, 'tasks' | 'notices'> {
  const { epoch } = snapshot
  const key = (id: string) => `server/${epoch}/${id}`
  const read = (revision: string) => BigInt(revision) <= BigInt(through)
  const notices: Notice[] = []
  const tasks: Task[] = []
  const current = new Set(
    live?.changes.flatMap((change) =>
      change.kind === 'put_notice' ? [change.value.id] : [],
    ),
  )
  if (!('tasks' in snapshot)) {
    for (const row of [...snapshot.notices, ...snapshot.history]) {
      const [source, problem] = summaryAreas[row.area]
      let title: Notice['title'] = { key: problem }
      if (row.busy)
        title = {
          key:
            source === 'service'
              ? 'activity_service_busy'
              : 'activity_restarting',
        }
      if (row.state === 'resolved') {
        if (source === 'core') title = { key: 'activity_recovered' }
        if (source === 'service') title = { key: 'activity_service_ready' }
        if (source === 'effect') title = { key: 'activity_applied' }
      }
      const revision = Number(row.revision)
      notices.push({
        ...row,
        key: key(row.id),
        source,
        title,
        revision,
        seenRevision: read(row.revision) ? revision : 0,
        updatedAt: row.updated_at ?? 0,
        firstAt: row.updated_at ?? 0,
        persistent: true,
        silent: read(row.revision) || !current.has(row.id),
      })
    }
    return { notices, tasks }
  }

  const byId = new Map<string, Task_Serialize>()
  const linked = new Set(snapshot.notices.map((n) => n.task_id))
  function addTask(t: Task_Serialize, history?: HistoryVersion) {
    byId.set(t.id, t)
    const name = t.run_ref.kind === 'core_download' ? t.run_ref.core : undefined
    const active = t.status === 'running' || t.status === 'queued'
    const root = t.parent_id ?? t.id
    tasks.push({
      id: key(t.id),
      parentId: t.parent_id ? key(t.parent_id) : undefined,
      source: t.source === 'network' ? 'effect' : t.source,
      title: taskTitle(t.title, t.step, active, name),
      status: t.status,
      seen: read(history?.revision ?? t.revision),
      progress: progressOf(t.progress),
      startedAt: t.started_at ?? 0,
      updatedAt: t.updated_at ?? 0,

      action: t.actions.flatMap((a) => actionFor(a, epoch, t))[0],
      history,
      persistent: !history || linked.has(root),
    })
  }
  function addNotice(n: Notice_Serialize, history?: HistoryVersion) {
    const profile = n.key.kind === 'profile_refresh' ? n.key.profile : undefined
    const name = profile ? (profiles.get(profile)?.name ?? profile) : undefined
    const task = n.task_id ? byId.get(n.task_id) : undefined
    const revision = Number(n.revision)
    const dismissed =
      'dismissed' in snapshot && snapshot.dismissed.some((d) => d.id === n.id)
    const title = activityTitle(n.message, name, n.version)
    const notice: Notice = {
      key: key(n.id),
      source: n.source === 'network' ? 'effect' : n.source,
      severity: n.severity,
      state: n.state,
      count: n.count,
      busy: n.busy,
      revision,
      seenRevision: read(n.revision) ? revision : 0,
      dismissedRevision: dismissed ? revision : undefined,
      firstAt: n.first_at ?? 0,
      updatedAt: n.updated_at ?? 0,
      title,
      silent: n.silent || read(n.revision) || !current.has(n.id),
      persistent: !history || n.persistent,
      history,
      actions: n.actions.flatMap((a) => actionFor(a, epoch, task)),
      detail: n.detail ?? undefined,
      linkedTask: n.task_id ? key(n.task_id) : undefined,
      version: { id: n.id, epoch, revision: n.revision },
    }
    if (n.message.kind === 'restarting')
      notice.body = {
        key: 'dashboard_widget_core_issue_restarting_detail',
        params: { attempt: n.message.attempt },
      }
    if (n.message.kind === 'recovered' && n.message.attempts > 0)
      notice.body = {
        key: 'activity_recovery_detail',
        params: { count: n.message.attempts },
      }
    if (profile && name && n.state === 'active') {
      notice.subscription = { uid: profile, name }
      notice.groupKey = key('subscriptions')
    }
    notices.push(notice)
  }
  for (const task of snapshot.tasks) addTask(task)
  for (const { item, id, revision } of snapshot.history) {
    if (item.kind === 'task') {
      addTask(item.task, { id, revision })
      for (const child of item.children) addTask(child, { id, revision })
    }
  }
  for (const notice of snapshot.notices) addNotice(notice)
  for (const { item, id, revision } of snapshot.history) {
    if (item.kind === 'notice') addNotice(item.notice, { id, revision })
  }
  return { notices, tasks }
}
