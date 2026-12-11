import type {
  ApplicationSettings_Serialize,
  ClashCore_Deserialize,
  ClashSettings_Serialize,
  NyanpasuAppConfig_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { commitConfig } from './outcome'
import { applyPatch } from './patch'

/** The config without the URLs that can carry credentials. */
function toApplicationSettings(
  config: NyanpasuAppConfig_Serialize,
): ApplicationSettings_Serialize {
  const {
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

const CORE_VERSIONS: Record<ClashCore_Deserialize, string> = {
  mihomo: 'v1.19.13',
  'clash-meta': 'v1.19.13',
  'mihomo-alpha': 'alpha-g1a2b3c4',
  'clash-rs': 'v0.9.1',
  'clash-rs-alpha': 'v0.9.2-alpha',
  meow: 'v0.1.0',
  'meow-alpha': 'v0.1.1-alpha',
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
  getCoreVersion: (_context, core) => CORE_VERSIONS[core],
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
