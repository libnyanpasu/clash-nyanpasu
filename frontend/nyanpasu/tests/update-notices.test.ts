import { expect, test } from 'vitest'
import { syncChanges, updates } from '@/components/activity/derive/updates'

const update = {
  revision: 1,
  phase: 'available' as const,
  downloaded: 4,
  total: 10,
  speed: null,
}
test.each([
  'ready',
  'available',
  'failed',
  'cancelled',
  'downloading',
  'verifying',
] as const)('update %s', (phase) => {
  const next = { ...update, phase, revision: 2 }
  expect(updates(next, update)).toEqual([])
  const changes = updates(undefined, next)
  expect(changes.length).toBeGreaterThan(0)
  if (phase === 'downloading')
    expect(changes[0]).toMatchObject({
      task: { progress: { done: 4 }, action: { kind: 'cancelUpdate' } },
    })
  if (phase === 'ready')
    expect(changes[1]).toMatchObject({
      notice: { persistent: true, body: { key: 'activity_install_hint' } },
    })
})
test('sync ignores stale updates and resolves conflicts', () => {
  const s = { revision: 2, open_conflicts: 2 }
  expect(syncChanges(s, s)).toEqual([])
  expect(syncChanges(undefined, s)).toMatchObject([
    { notice: { severity: 'warning' } },
  ])
  expect(syncChanges(s, { revision: 3, open_conflicts: 0 })).toMatchObject([
    { type: 'resolve' },
  ])
})
