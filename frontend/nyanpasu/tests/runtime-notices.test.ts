import { expect, test } from 'vitest'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import {
  coreNotices,
  delayedCore,
  serviceNotices,
  tunNotices,
} from '@/components/activity/derive/runtime'

const base = {
  controller: null,
  networkAtRisk: null,
  restartAttempt: null,
  kind: 'running',
} as const
const attempt = { ...base, kind: 'restarting', restartAttempt: 1 } as const
test('auto restart revises one notice and preserves count', () => {
  let state = initialActivity
  let prev: Parameters<typeof coreNotices>[1] = base
  for (const next of [attempt, { ...attempt, restartAttempt: 2 }, base]) {
    for (const action of coreNotices(prev, next))
      state = activityReducer(state, action, 1)
    prev = next
  }
  expect(state.notices).toMatchObject([
    {
      count: 2,
      state: 'resolved',
      revision: 3,
      body: { key: 'activity_recovery_detail', params: { count: 2 } },
    },
  ])
  expect(coreNotices(undefined, attempt)).toMatchObject([
    { notice: { silent: true } },
  ])
  expect(
    coreNotices(attempt, { ...base, kind: 'stopped_error' }),
  ).toMatchObject([{ notice: { title: { key: 'activity_exhausted' } } }])
  expect(coreNotices(attempt, { ...base, kind: 'stopped' })).toMatchObject([
    { type: 'remove' },
  ])
})
test.each(['unresponsive', 'host_unreachable'] as const)('delays %s', (kind) =>
  expect(delayedCore({ ...base, kind })).toBeDefined(),
)
test.each(['ready', 'exhausted', 'busy', 'incompatible'] as const)(
  'service %s',
  (kind) => {
    expect(
      serviceNotices({
        kind,
        busy: 'restarting',
        modeEnabled: true,
        fallback: false,
        hostSwitching: false,
        serviceVersion: null,
        requiredVersion: null,
      })[0].type,
    ).toBe(kind === 'ready' ? 'resolve' : 'upsert')
  },
)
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

test('a core still moving to the service is not reported as a fallback', () => {
  const service = {
    kind: 'ready',
    busy: null,
    modeEnabled: true,
    serviceVersion: null,
    requiredVersion: null,
  } as const

  expect(
    serviceNotices({ ...service, fallback: false, hostSwitching: true }),
  ).toEqual([])
  expect(
    serviceNotices({ ...service, fallback: true, hostSwitching: false }),
  ).toMatchObject([{ notice: { title: { key: 'activity_fallback' } } }])
})
