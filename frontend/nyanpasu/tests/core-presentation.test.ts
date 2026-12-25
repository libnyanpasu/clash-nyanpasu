import { expect, test } from 'vitest'
import { resolveCoreIssue } from '@/components/widgets/core-status/core-presentation'
import type { CoreView } from '@nyanpasu/query'

const view = (kind: CoreView['kind']): CoreView => ({
  kind,
  host: null,
  handingOffTo: null,
  controller: null,
  restartAttempt: null,
  hasStopReason: false,
  runningSince: null,
  service: {
    kind: 'ready',
    busy: null,
    modeEnabled: false,
    coreHost: null,
    fallback: false,
    bundledVersion: null,
    serviceVersion: null,
    requiredVersion: null,
    restartAttempts: 0,
    canUninstall: false,
  },
  networkAtRisk: null,
  tunInactive: false,
})

test('a core that is not installed leads to the core manager, not to a restart', () => {
  for (const kind of ['stopped', 'stopped_error'] as const) {
    const issue = resolveCoreIssue(view(kind), { notInstalled: true })
    expect(issue?.primaryAction).toBe('open_core_manager')
    expect(issue?.secondaryAction).toBeNull()
  }

  // An installed core that stopped is started again.
  expect(resolveCoreIssue(view('stopped'))?.primaryAction).toBe('start_core')
})

test('a running core reports no issue even when its version cannot be read', () => {
  expect(resolveCoreIssue(view('running'), { notInstalled: true })).toBeNull()
})
