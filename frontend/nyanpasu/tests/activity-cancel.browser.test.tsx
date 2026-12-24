import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ActivityAction } from '@/components/activity/activity-action'
import { Controls } from '@/components/activity/activity-controls'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { controls } from './activity-fixtures'

vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({ canCall: () => true }),
}))

test.for(['cancel', 'retry'] as const)(
  'the %s action keeps the selected run and vanishes when stale or read-only',
  async (kind, { onTestFinished }) => {
    const value = controls()
    const request = {
      epoch: 'e',
      task_id: 'old',
      expected_run: { kind: 'app_update' as const, run: '7' },
    }
    const tree = () => (
      <ActivityProvider>
        <Controls value={value}>
          <ActivityAction action={{ kind, request }} />
        </Controls>
      </ActivityProvider>
    )
    const view = await render(tree())
    onTestFinished(() => view.unmount())
    await view.getByRole('button').click()
    expect(value.run).toHaveBeenCalledWith(kind, request)
    value.state = 'stale'
    await view.rerender(tree())
    expect(view.container.querySelector('button')).toBeNull()
    value.state = 'ready'
    value.readOnly = true
    await view.rerender(tree())
    expect(view.container.querySelector('button')).toBeNull()
  },
)
