import { expect, test } from 'vitest'
import {
  activityReducer,
  freezeLocal,
  initialActivity,
  localSelection,
  selectHistory,
  selectOverlay,
} from '@/components/activity/activity-reducer'
import {
  localView,
  projectActivity,
} from '@/components/activity/server-projection'
import { desktop, download } from './activity-fixtures'

test('a failed run with a live incident has just one row and targets only its exact run', () => {
  const data = desktop()
  const task = download()
  task.status = 'failed'
  task.finished_at = 3000
  data.history.push({
    id: 'history',
    revision: '10',
    archived_at: 3000,
    item: { kind: 'task', task, children: [] },
  })
  data.notices.push({
    id: 'failure',
    key: { kind: 'core_download', core: 'mihomo' },
    message: { kind: 'core_download_failed' },
    task_id: task.id,
    actions: [
      { kind: 'retry', task: task.id },
      { kind: 'retry', task: 'older' },
    ],
    state: 'active',
    severity: 'error',
    source: 'update',
    revision: '10',
    count: 1,
    first_at: 3000,
    updated_at: 3000,
    persistent: true,
    busy: false,
    silent: false,
    detail: null,
    version: null,
  })
  const state = { ...projectActivity(data, new Map(), '0'), open: false }
  expect(selectHistory(state, 5000)).toEqual([])
  expect(selectOverlay(state, 1).cards).toEqual([])
  expect(state.notices[0].actions).toEqual([
    {
      kind: 'retry',
      request: {
        epoch: data.epoch,
        task_id: task.id,
        expected_run: task.run_ref,
      },
    },
  ])
})

test('clear and undo ignore newer local rows and replacements with the same id', () => {
  const add = (id: string, now: number, state = initialActivity) =>
    activityReducer(
      state,
      {
        type: 'task',
        task: { id, source: 'import', title: { text: id }, status: 'failed' },
      },
      now,
    )
  const local = add('old', 2, add('keep', 1))
  const selected = freezeLocal(localView(local), 10)
  const current = add('new', 12, add('keep', 11, local))
  const removed = localSelection(current, selected, 'local/webview/')
  const cleared = activityReducer(
    current,
    { type: 'clear', selection: removed },
    13,
  )
  expect(cleared.tasks.map((t) => t.id)).toEqual(['new', 'keep'])
  const restored = activityReducer(
    cleared,
    { type: 'restore', snapshot: removed },
    14,
  )
  expect(restored.tasks).toEqual(current.tasks)
})
