import type { AppUpdateSnapshot, SyncStatus } from '@nyanpasu/rpc/types'
import type { Change, EventData } from '../types'

type Update = Pick<
  AppUpdateSnapshot,
  'phase' | 'revision' | 'release' | 'downloaded' | 'total' | 'speed' | 'error'
>
type Sync = Pick<
  SyncStatus,
  'revision' | 'open_conflicts' | 'last_error' | 'progress'
>
export function updates(prev: Update | undefined, s: Update): Change[] {
  if (prev && s.revision <= prev.revision) return []
  const version = s.release?.version ?? ''
  const id = 'app.update.download'
  const base = {
    key: 'app.update',
    source: 'update',
    severity: 'info',
  } as const
  const { phase } = s
  const changes: Change[] = []
  if (['downloading', 'verifying', 'cancelling'].includes(phase)) {
    changes.push({
      type: 'task',
      task: {
        id,
        source: 'update',
        status: 'running',
        title: { key: 'settings_about_update_downloading' },
        progress: s.total
          ? {
              done: s.downloaded,
              total: s.total,
              bytes: true,
              rate: s.speed ?? undefined,
            }
          : undefined,
        action: phase === 'cancelling' ? undefined : { kind: 'cancelUpdate' },
      },
    })
  } else {
    const status = phase === 'failed' ? 'failed' : 'cancelled'
    changes.push({
      type: 'finish',
      id,
      status: phase === 'ready' ? 'succeeded' : status,
    })
  }
  if (
    phase === prev?.phase &&
    version === prev.release?.version &&
    s.error === prev.error
  )
    return changes
  let notice: EventData | undefined
  if (phase === 'ready')
    notice = {
      ...base,
      title: { key: 'activity_ready', params: { version } },
      body: { key: 'activity_install_hint' },
      persistent: true,
      actions: [{ kind: 'update' }, { kind: 'install' }],
    }
  if (phase === 'failed')
    notice = {
      ...base,
      severity: 'error',
      title: { key: 'settings_about_update_failed' },
      detail: s.error ?? undefined,
      actions: [{ kind: 'details' }, { kind: 'retryUpdate' }],
    }
  if (phase === 'available')
    notice = {
      ...base,
      silent: true,
      title: { key: 'settings_about_update_version', params: { version } },
      actions: [{ kind: 'update' }],
    }
  changes.push(
    notice ? { type: 'upsert', notice } : { type: 'remove', key: base.key },
  )
  return changes
}
export function syncChanges(
  prev: Sync | undefined,
  s: Sync,
  manual = false,
): Change[] {
  if (prev && s.revision <= prev.revision) return []
  const changes: Change[] = []
  const id = 'sync.run'
  const key = 'sync.config'
  const count = s.open_conflicts
  if (s.progress)
    changes.push({
      type: 'task',
      task: {
        id,
        source: 'sync',
        title: { key: 'activity_sync' },
        status: 'running',
        progress: s.progress,
      },
    })
  else if (prev?.progress)
    changes.push({
      type: 'finish',
      id,
      status: s.last_error ? 'failed' : 'succeeded',
    })
  if (count && count !== prev?.open_conflicts)
    changes.push({
      type: 'upsert',
      notice: {
        key,
        source: 'sync',
        severity: 'warning',
        title: { key: 'activity_conflicts', params: { count } },
        actions: [{ kind: 'sync' }],
      },
    })
  if (
    !count &&
    s.last_error &&
    !manual &&
    prev &&
    (prev.open_conflicts ||
      JSON.stringify(prev.last_error) !== JSON.stringify(s.last_error))
  )
    changes.push({
      type: 'upsert',
      notice: {
        key,
        source: 'sync',
        severity: 'warning',
        title: { key: 'settings_sync_status_failed' },
        detail: JSON.stringify(s.last_error, null, 2),
        actions: [{ kind: 'details' }, { kind: 'sync' }],
      },
    })
  if (!count && !s.last_error && (prev?.open_conflicts || prev?.last_error))
    changes.push({ type: 'resolve', key, title: { key: 'activity_done' } })
  return changes
}
