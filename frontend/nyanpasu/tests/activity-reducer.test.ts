import { expect, test } from 'vitest'
import {
  activityReducer,
  initialActivity,
  selectAttentionCount,
  selectHistory,
  selectOverlay,
  selectPanelTasks,
  selectRunningTasks,
} from '@/components/activity/activity-reducer'
import type { Change, EventData } from '@/components/activity/types'

const event: EventData = {
  key: 'core',
  severity: 'warning',
  source: 'core',
  title: { text: 'test' },
}
const add = (patch: Partial<EventData> = {}): Change => ({
  type: 'upsert',
  notice: { ...event, ...patch },
})
test('dismissal survives repeats but escalation reopens the card', () => {
  let s = activityReducer(initialActivity, add(), 1)
  s = activityReducer(s, { type: 'dismiss', key: 'core' }, 2)
  s = activityReducer(s, add(), 3)
  expect(selectOverlay(s, 1).cards).toHaveLength(0)
  expect(selectAttentionCount(s)).toBe(1)
  s = activityReducer(s, add({ severity: 'error' }), 4)
  for (const key of ['a', 'b'])
    s = activityReducer(s, add({ key, groupKey: 'group' }), 5)
  expect(selectOverlay(s, 1).overflow).toBe(1)
  expect(selectOverlay(s, 3).cards[1]).toHaveLength(2)
  expect(selectOverlay(s, 1).cards[0][0].revision).toBe(3)
  s = activityReducer(
    s,
    { type: 'resolve', key: 'core', title: event.title },
    6,
  )
  expect(s.notices.find((n) => n.key === 'core')?.state).toBe('resolved')
})
test('history is bounded and undo preserves new events', () => {
  let s = initialActivity
  for (let i = 0; i < 102; i++)
    s = activityReducer(s, add({ key: String(i), silent: true }), i)
  expect(s.notices).toHaveLength(100)
  const cleared = activityReducer(s, { type: 'clear' }, 103)
  expect(cleared.notices).toEqual([])
  const next = activityReducer(cleared, add(), 104)
  expect(
    activityReducer(next, { type: 'restore', snapshot: s }, 105).notices,
  ).toHaveLength(101)
})
test('parents wait for all children and short tasks stay out of running', () => {
  const task = {
    id: 'parent',
    title: event.title,
    source: event.source,
    status: 'running' as const,
    progress: { done: 0, total: 5 },
  }
  let s = activityReducer(initialActivity, { type: 'task', task }, 0)
  expect(selectRunningTasks(s, 999)).toEqual([])
  for (let i = 0; i < 5; i++)
    s = activityReducer(
      s,
      {
        type: 'task',
        task: {
          ...task,
          id: String(i),
          parentId: 'parent',
          status: i ? 'succeeded' : 'failed',
        },
      },
      100,
    )
  expect(s.tasks.find((t) => t.id === 'parent')).toMatchObject({
    status: 'failed',
    progress: { done: 4, failed: 1 },
  })
  expect(selectRunningTasks(s, 1100)).toEqual([])
})
test('degraded writes increment a single phase', () => {
  const change = {
    type: 'upsert',
    increment: true,
    notice: { ...event, key: 'degradation:apply' },
  } as const
  expect(
    activityReducer(activityReducer(initialActivity, change, 0), change, 1)
      .notices,
  ).toMatchObject([{ count: 2 }])
})

test('success lingers only in the panel and is not yet clearable', () => {
  const start = activityReducer(
    initialActivity,
    {
      type: 'task',
      task: {
        id: 'a',
        status: 'running',
        source: 'core',
        title: { text: 'download' },
      },
    },
    0,
  )
  const done = activityReducer(
    start,
    { type: 'finish', id: 'a', status: 'succeeded' },
    2000,
  )
  expect(selectRunningTasks(done, 2500)).toEqual([])
  expect(selectPanelTasks(done, 2500)).toHaveLength(1)
  expect(selectHistory(done, 2500)).toEqual([])
  expect(activityReducer(done, { type: 'clear' }, 2500).tasks).toHaveLength(1)
  expect(activityReducer(done, { type: 'clear' }, 4000).tasks).toEqual([])
})
