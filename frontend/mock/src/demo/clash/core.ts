import type {
  ClashApiConfig_Serialize,
  CoreStateDetail_Serialize,
  CoreStateSummary_Serialize,
  CoreStatusInfo_Serialize,
  CoreStatusSummary_Serialize,
  ExecutionHost,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { committed } from './outcome'
import {
  CORE_PID,
  CORE_VERSION,
  currentProfile,
  renderProfileYaml,
  type ClashState,
} from './state'

const MIXED_PORT = 7890
const CONTROLLER = '127.0.0.1:9090'
const START_FAILURE =
  'the core exited: listen tcp 127.0.0.1:7890: address already in use'

const connectivity = ({ core }: ClashState) =>
  core.run === 'running'
    ? ({ kind: 'connected' } as const)
    : ({ kind: 'shut_down' } as const)

const detail = ({ core }: ClashState): CoreStateDetail_Serialize =>
  core.run === 'running'
    ? { Running: { epoch: 1, pid: CORE_PID } }
    : { Stopped: { reason: core.run === 'failed' ? START_FAILURE : null } }

const summary = ({ core }: ClashState): CoreStateSummary_Serialize =>
  core.run === 'running'
    ? { Running: { epoch: 1 } }
    : {
        Stopped: {
          has_reason: core.run === 'failed',
          reason_kind: core.run === 'failed' ? 'error' : 'user',
        },
      }

const changedAt = ({ core }: ClashState) => core.since

export const executionHost = (world: DemoWorld): ExecutionHost =>
  world.app.config.enable_service_mode && world.app.service.status === 'running'
    ? 'service'
    : 'local'

export const coreStatus = (
  state: ClashState,
  host: ExecutionHost = 'local',
): CoreStatusInfo_Serialize => ({
  controller: { UnixSocket: '/run/nyanpasu/core.sock' },
  host,
  connectivity: connectivity(state),
  generation: 1,
  state: detail(state),
  state_changed_at: changedAt(state),
  revision: { epoch: 1, generation: 1, effective_hash: 'demo' },
  healthy: state.core.run === 'running',
})

export const coreStatusSummary = (
  state: ClashState,
  host: ExecutionHost = 'local',
): CoreStatusSummary_Serialize => ({
  controller: 'UnixSocket',
  host,
  connectivity: connectivity(state),
  generation: 1,
  state: summary(state),
  state_changed_at: changedAt(state),
  revision: { epoch: 1, generation: 1 },
  healthy: state.core.run === 'running',
})

const liveConfig = (state: ClashState): ClashApiConfig_Serialize => ({
  port: 0,
  mode: state.mode,
  ipv6: false,
  'socket-port': 0,
  'allow-lan': false,
  'log-level': 'info',
  'mixed-port': MIXED_PORT,
  'redir-port': 0,
  'socks-port': 0,
  'tproxy-port': 0,
  'tun-enabled': false,
  'external-controller': CONTROLLER,
  secret: null,
})

export const coreHandlers: MockHandlers<DemoWorld> = {
  getCoreStatus: ({ world }) => coreStatus(world.clash, executionHost(world)),
  getCoreStatusSummary: ({ world }) =>
    coreStatusSummary(world.clash, executionHost(world)),
  getClashInfo: () => ({ port: MIXED_PORT, server: CONTROLLER, secret: null }),
  clashApiGetConfigs: ({ world }) => liveConfig(world.clash),
  clashApiGetSettings: ({ world }) => {
    const { secret: _secret, ...settings } = liveConfig(world.clash)
    return settings
  },
  clashApiGetVersion: () => ({ version: CORE_VERSION, meta: true }),
  getRuntimeYaml: ({ world }) => {
    const profile = currentProfile(world.clash)
    if (!profile) return ''
    return profile.fileContent ?? renderProfileYaml(profile.spec)
  },
  getRuntimeExists: () => [
    'mixed-port',
    'mode',
    'proxies',
    'proxy-groups',
    'rules',
  ],
  getRuntimeConfig: ({ world }) => liveConfig(world.clash),
  inspectRuntime: () => null,
  inspectAppliedRuntime: () => null,
  getPostprocessingOutput: () => ({ scopes: {}, global: {}, advice: [] }),
  stopCore: ({ world, now, events }) => {
    world.clash.core = { run: 'stopped', since: now() }
    world.app.config.core_run_intent = 'stopped'
    const host = executionHost(world)
    events.coreStatusChangedEvent.emit(coreStatus(world.clash, host))
    events.coreStatusSummaryChangedEvent.emit(
      coreStatusSummary(world.clash, host),
    )
    return null
  },
  setProxyMode: ({ world, events }, mode) => {
    world.clash.mode = mode
    world.app.clashConfig.overrides.mode = mode
    events.stateChangedEvent.emit({ kind: 'clash_config' })
    return committed(null)
  },
}
