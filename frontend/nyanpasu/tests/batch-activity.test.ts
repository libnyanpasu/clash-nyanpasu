import { expect, test } from 'vitest'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import {
  updateChild,
  updateProviders,
} from '@/components/activity/bridges/block-tasks'
import type { Change } from '@/components/activity/types'

test('partial batch keeps the failed child retryable', async () => {
  let state = initialActivity
  const publish = (c: Change) => {
    state = activityReducer(state, c, 1)
  }
  await updateProviders(
    'retryRule',
    ['1', '2', '3', '4', '5'],
    async (n) => {
      if (n === '2') throw Error('offline')
    },
    publish,
  )
  expect(state.tasks.find((t) => !t.parentId)).toMatchObject({
    status: 'failed',
    progress: { done: 4, total: 5, failed: 1 },
  })
  expect(state.tasks.find((t) => t.action)?.action).toEqual({
    kind: 'retryRule',
    id: '2',
  })
  for (let i = 0; i < 105; i++)
    publish({
      type: 'upsert',
      notice: {
        key: String(i),
        source: 'sync',
        title: { text: 'done' },
        severity: 'success',
      },
    })
  publish({ type: 'clear' })
  expect(state.tasks).toHaveLength(6)
  expect(state.tasks.find((t) => t.action)?.action).toEqual({
    kind: 'retryRule',
    id: '2',
  })
  await updateChild('retryRule', '2', async () => {}, publish)
  expect(state.tasks.find((t) => !t.parentId)?.status).toBe('succeeded')
  expect(state.notices[0].state).toBe('history')
  publish({ type: 'clear' })
  expect(state.tasks).toEqual([])
})
