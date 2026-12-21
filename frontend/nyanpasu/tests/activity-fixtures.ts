import { vi } from 'vitest'
import type { ActivityControls } from '@/components/activity/activity-controls'
import type {
  ActivitySnapshot_Serialize,
  Task_Serialize,
} from '@nyanpasu/rpc/types'

export function desktop(): ActivitySnapshot_Serialize {
  return {
    epoch: 'desktop',
    revision: '10',
    tasks: [],
    notices: [],
    history: [],
    read_through: '0',
    dismissed: [],
    notifications_enabled: true,
  }
}

export function download(): Task_Serialize {
  return {
    id: 'download',
    parent_id: null,
    source: 'update',
    origin: 'user',
    revision: '10',
    step: 'downloading',
    title: { kind: 'core_downloading' },
    status: 'running',
    run_ref: { kind: 'core_download', core: 'mihomo', updater_id: '1' },
    actions: [],
    started_at: 1,
    updated_at: 3000,
    finished_at: null,
    progress: { kind: 'bytes', done: '256', total: '1024', per_second: '12' },
    error: null,
  }
}

export function controls(): ActivityControls {
  return {
    state: 'ready',
    readOnly: false,
    refresh: vi.fn(),
    clear: vi.fn(),
    run: vi.fn(),
    snackbar: vi.fn(),
    report: undefined,
  }
}
export function terminal(status: 'failed' | 'succeeded', updaterId: string) {
  const snapshot = desktop()
  const task = download()
  task.status = status
  task.run_ref = {
    kind: 'core_download',
    core: 'mihomo',
    updater_id: updaterId,
  }
  task.title =
    status === 'failed'
      ? { kind: 'core_download_failed' }
      : { kind: 'core_updated' }
  task.finished_at = task.updated_at
  const row = {
    id: 'row',
    revision: '10',
    archived_at: 3000,
    item: { kind: 'task' as const, task, children: [] },
  }
  snapshot.history.push(row)
  const report: ActivityControls['report'] = {
    snapshot,
    receivedAt: 3000,
    stale: false,
    live: {
      epoch: 'desktop',
      base_revision: '9',
      revision: '10',
      changes: [{ kind: 'put_history', value: row }],
    },
  }
  return report
}
