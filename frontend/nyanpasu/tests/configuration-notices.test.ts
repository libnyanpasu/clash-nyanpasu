import { expect, test } from 'vitest'
import {
  activityReducer,
  initialActivity,
  selectOverlay,
} from '@/components/activity/activity-reducer'
import { configuration } from '@/components/activity/derive/config'

const source = {
  origin: 'scheduled_refresh',
  health: 'blocked',
  outcome: { kind: 'failed' },
  profile: 'a',
  at: 1,
} as const
const frame = { event_seq: 1, sources: [source], effects: [] }
test('only distinct receipts count and multiple failed subscriptions merge', () => {
  const first = configuration(undefined, frame, [], new Map())
  const state = activityReducer(initialActivity, first[0], 1)
  expect(selectOverlay(state, 3).cards).toHaveLength(0)
  expect(configuration(frame, frame, state.notices, new Map())).toEqual([])
  const second = configuration(
    frame,
    { ...frame, sources: [{ ...source, at: 2 }] },
    state.notices,
    new Map(),
  )
  expect(second).toMatchObject([{ notice: { count: 2, silent: false } }])
  const many = configuration(
    frame,
    { ...frame, sources: [source, { ...source, profile: 'b' }] },
    state.notices,
    new Map(),
  )
  expect(
    selectOverlay(
      many.reduce((s, c) => activityReducer(s, c, 2), state),
      3,
    ).cards[0],
  ).toHaveLength(2)
})
test('blocked effects resolve on recovery', () => {
  const effect = {
    kind: 'system_proxy',
    health: 'blocked',
    applied_revision: 0,
    desired_revision: 1,
    attempts: 1,
    automatic_remaining: 0,
    has_diagnostic: false,
  } as const
  const blocked = { ...frame, sources: [], effects: [effect] }
  expect(configuration(undefined, blocked, [], new Map())[0].type).toBe(
    'upsert',
  )
  expect(
    configuration(
      blocked,
      { ...blocked, effects: [{ ...effect, health: 'healthy' }] },
      [],
      new Map(),
    )[0].type,
  ).toBe('resolve')
})
test('an effect the host does not have raises no notice', () => {
  const effect = {
    kind: 'system_proxy',
    health: 'blocked',
    applied_revision: 0,
    desired_revision: 1,
    attempts: 1,
    automatic_remaining: 0,
    has_diagnostic: false,
    code: 'system_proxy_unsupported',
  } as const
  const blocked = { ...frame, sources: [], effects: [effect] }
  expect(configuration(undefined, blocked, [], new Map())).toEqual([])
  expect(
    configuration(
      undefined,
      { ...blocked, effects: [{ ...effect, code: 'pac_unsupported' }] },
      [],
      new Map(),
    ),
  ).toHaveLength(1)
})
