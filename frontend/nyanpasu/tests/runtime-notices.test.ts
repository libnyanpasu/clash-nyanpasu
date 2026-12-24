import { expect, test } from 'vitest'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import { tunNotices } from '@/components/activity/derive/runtime'

test('a TUN listener the core could not start keeps one notice until it runs', () => {
  let state = initialActivity
  for (const action of tunNotices(true))
    state = activityReducer(state, action, 1)
  for (const action of tunNotices(true))
    state = activityReducer(state, action, 2)
  expect(state.notices).toMatchObject([
    {
      key: 'core.tun',
      severity: 'error',
      state: 'active',
      title: { key: 'activity_tun_inactive' },
      actions: [{ kind: 'service' }, { kind: 'logs' }],
    },
  ])
  for (const action of tunNotices(false))
    state = activityReducer(state, action, 3)
  expect(state.notices.filter((n) => n.state === 'active')).toEqual([])
})
test('an unsettled TUN listener keeps the notice dismissed', () => {
  let state = initialActivity
  const apply = (inactive: boolean | null) => {
    for (const action of tunNotices(inactive))
      state = activityReducer(state, action, 1)
  }
  apply(true)
  state = activityReducer(state, { type: 'dismiss', key: 'core.tun' }, 2)
  apply(null)
  apply(true)
  const [notice] = state.notices
  expect(notice.state).toBe('active')
  expect(notice.dismissedRevision).toBe(notice.revision)
})
