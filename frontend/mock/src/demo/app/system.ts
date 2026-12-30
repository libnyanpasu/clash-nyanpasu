import type { AppUpdateSummary_Serialize } from '@nyanpasu/rpc/types'
import type { MockContext, MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { createService, type ServiceCondition } from './state'

function toUpdateSummary(
  snapshot: DemoWorld['app']['update'],
): AppUpdateSummary_Serialize {
  const { error, endpoints: _endpoints, release, ...rest } = snapshot
  return {
    ...rest,
    release: release && { version: release.version, date: release.date },
    has_error: error !== null,
  }
}

function setService(
  { world, now, events }: MockContext<DemoWorld>,
  condition: ServiceCondition,
) {
  world.app.service = createService(condition, now())
  events.serviceStatusChangedEvent.emit(world.app.service)
  const { server, ...summary } = world.app.service
  events.serviceStatusSummaryChangedEvent.emit({
    ...summary,
    server_reported: server !== null,
    compat:
      summary.compat.kind === 'unparsable'
        ? { kind: 'unparsable' }
        : summary.compat,
  })
  return null
}

function setUpdate(
  { world, events }: MockContext<DemoWorld>,
  change: Partial<DemoWorld['app']['update']>,
) {
  const next = { ...world.app.update, ...change }
  next.revision += 1
  world.app.update = next
  events.appUpdateStateChanged.emit(next)
  events.appUpdateSummaryChanged.emit(toUpdateSummary(next))
  return next
}

/** The system service, system proxy, CLI integration, and application updates. */
export const systemHandlers: MockHandlers<DemoWorld> = {
  statusService: ({ world }) => world.app.service,
  getServiceStatusSummary: ({ world }) => {
    const { server, ...summary } = world.app.service
    return { ...summary, server_reported: server !== null }
  },
  installService: (context) => setService(context, 'stopped'),
  updateService: (context) => setService(context, 'running'),
  uninstallService: (context) => setService(context, 'not_installed'),
  startService: (context) => setService(context, 'running'),
  stopService: (context) => setService(context, 'stopped'),
  restartService: (context) => setService(context, 'running'),
  getServiceInstallPrompt: () =>
    'sudo nyanpasu-service install && sudo nyanpasu-service start',

  getSysProxy: ({ world }) => {
    const { config, osProxy } = world.app
    return {
      enable: config.enable_system_proxy,
      host: osProxy.host,
      port: osProxy.port,
      bypass: config.system_proxy_bypass,
      server: `${osProxy.host}:${osProxy.port}`,
    }
  },

  getAppUpdateState: ({ world }) => world.app.update,
  getAppUpdateSummary: ({ world }) => toUpdateSummary(world.app.update),
  getAppUpdateChangelog: () => ({ entries: [], compare_url: null }),
  checkAppUpdate: (context) =>
    setUpdate(context, {
      phase:
        context.world.app.update.phase === 'failed' ? 'failed' : 'up_to_date',
      last_checked_at: new Date(context.now()).toISOString(),
    }),
  downloadAppUpdate: ({ world }) => world.app.update,
  cancelAppUpdateDownload: ({ world }) => world.app.update,
  installAppUpdate: ({ world }) => world.app.update,
  discardAppUpdatePackage: ({ world }) => world.app.update,

  probeDirectEgress: ({ world }) => {
    if (!world.app.config.enable_local_ip_probe) return { kind: 'disabled' }
    if (world.app.clashConfig.enable_tun_mode) return { kind: 'tun_enabled' }
    return {
      kind: 'probed',
      ipv4: {
        address: '203.0.113.42',
        source: {
          kind: 'stun',
          host: 'stun.example.com',
          port: 3478,
          transport: 'udp',
        },
        country: 'JP',
      },
      ipv6: null,
    }
  },

  getCoreDir: () => '/home/demo/.local/share/clash-nyanpasu/cores',
  getCoreAgentSkills: () => [],
  getCoreAgentSkillsSummary: () => [],
  getCliIntegration: () => ({
    cli: {
      executable: '/usr/bin/nyanpasu-cli',
      state: 'linked',
      link: '/home/demo/.local/bin/nyanpasu-cli',
      on_path: true,
      path_command: null,
      system_command: null,
    },
    skill: {
      skill: '/usr/share/clash-nyanpasu/skills/nyanpasu-cli',
      digest: 'sha256:demo000000000000',
      agents: [],
    },
  }),

  getNetworkAutomationStatus: () => ({
    supported: false,
    network: null,
    applied: null,
  }),
  getTransparentProxyStatus: () => ({
    supported: false,
    active: false,
    mode: null,
    revision: null,
    error: null,
  }),
  getTransparentProxyStatusSummary: () => ({
    supported: false,
    active: false,
    mode: null,
    revision: null,
    has_error: false,
  }),
  getTransparentProxyDiagnostics: () => ({ kind: 'unsupported' }),
  takePendingDeepLinks: () => [],
}
