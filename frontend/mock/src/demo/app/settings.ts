import type {
  ApplicationSettings_Serialize,
  ClashCore_Serialize,
  ClashSettings_Serialize,
  CoreSlotSummary_Serialize,
  NyanpasuAppConfig_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { commitConfig } from './outcome'
import { applyPatch } from './patch'

/** The config without the URLs and local paths that can carry credentials. */
function toApplicationSettings(
  config: NyanpasuAppConfig_Serialize,
): ApplicationSettings_Serialize {
  const {
    first_run: _firstRun,
    profile_file_opener: _opener,
    default_latency_test,
    pac_url,
    network_automation,
    ...settings
  } = config
  return {
    ...settings,
    latency_test_configured: default_latency_test !== '',
    pac_configured: Boolean(pac_url),
    network_automation_enabled: network_automation.enabled,
  }
}

const HOTKEY_FUNCTIONS = [
  'open_or_close_dashboard',
  'clash_mode_rule',
  'clash_mode_global',
  'clash_mode_direct',
  'toggle_system_proxy',
  'enable_system_proxy',
  'disable_system_proxy',
  'toggle_tun_mode',
  'enable_tun_mode',
  'disable_tun_mode',
]

const CORE_VERSIONS: Record<ClashCore_Serialize, string> = {
  mihomo: 'v1.19.15',
  'mihomo-alpha': 'alpha-g1a2b3c4',
  'clash-rs': 'v0.9.1',
  'clash-rs-alpha': 'v0.9.2-alpha',
  meow: 'v0.1.0',
  'meow-alpha': 'v0.1.1-alpha',
}

const CORES = Object.keys(CORE_VERSIONS) as ClashCore_Serialize[]

function coreSlots(world: DemoWorld): CoreSlotSummary_Serialize[] {
  return CORES.map((core) => ({
    core,
    selected: world.app.config.core === core,
    source: core.endsWith('-alpha') ? 'managed' : 'bundled',
    version: CORE_VERSIONS[core],
    blocked: null,
    unanchored: core.endsWith('-alpha'),
  }))
}

function channel(core: ClashCore_Serialize) {
  return core.endsWith('-alpha') ? 'channel:alpha' : 'channel:stable'
}

function catalogSummaries() {
  return CORES.map((core) => ({
    core,
    version: CORE_VERSIONS[core],
    blocked: null,
  }))
}

/** Reads and patches of the application and the persistent Clash settings. */
export const settingsHandlers: MockHandlers<DemoWorld> = {
  getAppSettings: ({ world }) => toApplicationSettings(world.app.config),
  getAppConfig: ({ world }) => world.app.config,
  getClashConfig: ({ world }) => world.app.clashConfig,
  getClashSettings: ({ world }): ClashSettings_Serialize => {
    const {
      overrides: { secret: _secret, ...overrides },
      web_ui_list: _webUiList,
      dns: _dns,
      ...settings
    } = world.app.clashConfig
    return { ...settings, overrides }
  },
  getConfigFeatures: () => ({
    tun: {
      stack: { kind: 'values', value: ['system', 'gvisor', 'mixed'] },
      congestion_controller: { kind: 'ignored' },
    },
    dns: {
      keys: { kind: 'ignored' },
      enhanced_mode: {
        kind: 'values',
        value: ['normal', 'fake-ip', 'redir-host'],
      },
      fake_ip_filter_mode: {
        kind: 'values',
        value: ['blacklist', 'whitelist', 'rule'],
      },
      list_values: true,
      fallback_filter_geosite: true,
    },
  }),
  listCoreSlotsSummary: ({ world }) => coreSlots(world),
  listCoreSlots: ({ world }) =>
    coreSlots(world).map((summary) => ({
      summary,
      installed_tags:
        summary.source === 'managed' ? [channel(summary.core)] : [],
    })),
  inspectCoreCatalogSummary: catalogSummaries,
  inspectCoreCatalog: ({ now }) =>
    catalogSummaries().map((summary) => {
      const id = channel(summary.core)
      return {
        summary,
        updated_at: new Date(now()).toISOString(),
        selected_tags: [id],
        variants: [
          {
            tags: [{ id, name: id.split(':')[1], group: 'channel' }],
            version: summary.version,
            blocked: null,
            checksum: summary.core.endsWith('-alpha')
              ? 'parsed'
              : 'authoritative',
          },
        ],
      }
    }),
  refreshCoreCatalog: () => null,
  changeClashCore: (context, core) => {
    context.world.app.config.core = core === 'clash-meta' ? 'mihomo' : core
    commitConfig(context, 'application')
    return null
  },
  updateCore: () => 1,
  inspectUpdater: () => ({
    id: 1,
    state: 'done',
    downloader: {
      state: 'finished',
      downloaded: 14_500_000,
      total: 14_500_000,
      speed: 0,
    },
  }),
  inspectUpdaterSummary: () => ({
    id: 1,
    state: 'done',
    downloader: {
      state: 'finished',
      downloaded: 14_500_000,
      total: 14_500_000,
      speed: 0,
    },
  }),
  getLogoEasterEgg: () => null,
  getHotkeys: ({ world }) => world.app.config.hotkeys,
  getHotkeyFunctions: () => HOTKEY_FUNCTIONS,
  getReleaseChannel: ({ world }) => ({
    current: world.app.config.release_channel ?? 'stable',
    installed: 'stable',
  }),
  getIpLookupProviders: () => [
    {
      provider: 'ip_sb',
      ipv4_url: 'https://api-ipv4.ip.example.com/geoip',
      ipv6_url: 'https://api-ipv6.ip.example.com/geoip',
    },
    {
      provider: 'ipify',
      ipv4_url: 'https://api.ipify.example.com?format=json',
      ipv6_url: 'https://api64.ipify.example.com?format=json',
    },
  ],
  testStunServer: () => ({
    udp_ipv4: { kind: 'answered', address: '203.0.113.42', latency_ms: 28 },
    udp_ipv6: { kind: 'no_address' },
    tcp_ipv4: { kind: 'answered', address: '203.0.113.42', latency_ms: 41 },
    tcp_ipv6: { kind: 'no_address' },
    capabilities: {
      udp: { ipv4: true, ipv6: false },
      tcp: { ipv4: true, ipv6: false },
    },
  }),

  patchAppConfig: (context, patch) => {
    applyPatch(context.world.app.config, patch)
    return commitConfig(context, 'application')
  },
  patchSystemSettings: (context, patch) => {
    applyPatch(context.world.app.config, patch)
    return commitConfig(context, 'application')
  },
  setHotkeys: (context, hotkeys) => {
    context.world.app.config.hotkeys = hotkeys
    return commitConfig(context, 'application')
  },
  setServiceMode: (context, enabled) => {
    context.world.app.config.enable_service_mode = enabled
    return commitConfig(context, 'application')
  },
  setRemoteAccess: (context, config) => {
    applyPatch(context.world.app.config.remote_access, config)
    return commitConfig(context, 'application')
  },
  setReleaseChannel: (context, channel) => {
    context.world.app.config.release_channel = channel
    return commitConfig(context, 'application')
  },
  patchClashConfig: (context, patch) => {
    applyPatch(context.world.app.clashConfig, patch)
    return commitConfig(context, 'clash')
  },
  patchClashSystemConfig: (context, patch) => {
    applyPatch(context.world.app.clashConfig, patch)
    return commitConfig(context, 'clash')
  },
  patchRuntimeOverrides: (context, patch) => {
    applyPatch(context.world.app.clashConfig.overrides, patch)
    return commitConfig(context, 'clash')
  },
  patchRuntimeAccess: (context, patch) => {
    applyPatch(context.world.app.clashConfig.overrides, patch)
    return commitConfig(context, 'clash')
  },
}
