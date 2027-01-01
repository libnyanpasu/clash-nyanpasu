import type {
  ActivitySnapshot_Serialize,
  AppUpdateSnapshot_Serialize,
  ClashConfig_Serialize,
  ConfigBackupEntry_Serialize,
  I18nLanguage_Serialize,
  NyanpasuAppConfig_Serialize,
  ServiceStatusInfo_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockRandom } from '../../random'
import type { DemoScenario } from '../scenario'

export const DEMO_APP_VERSION = '2.0.1'

/** Application settings, key-value storage and the app's own status. */
export interface AppState {
  config: NyanpasuAppConfig_Serialize
  /** The persistent Clash config, which the settings pages edit. */
  clashConfig: ClashConfig_Serialize
  /** Frontend key-value storage: the JSON text of each value by its key. */
  storage: Record<string, string>
  /** Orders every storage commit, as the backend's store does. */
  storageRevision: number
  /** The count of commits of each configuration domain. */
  sourceVersions: { application: number; clash: number }
  service: ServiceStatusInfo_Serialize
  update: AppUpdateSnapshot_Serialize
  backups: ConfigBackupEntry_Serialize[]
  activity: ActivitySnapshot_Serialize
  /** The operating system's proxy, which the app's system proxy switch sets. */
  osProxy: { host: string; port: number }
}

const DEFAULT_BYPASS =
  'localhost;127.*;10.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;192.168.*;<local>'

function createAppConfig(
  configured: boolean,
  language: I18nLanguage_Serialize,
): NyanpasuAppConfig_Serialize {
  return {
    app_singleton_port: 33331,
    app_log_level: 'info',
    core_logs: { shard_size_mib: 8, max_size_mib: 256, compression: 'preset' },
    first_run: {},
    language,
    theme_mode: 'system',
    traffic_graph: true,
    enable_memory_usage: true,
    lighten_animation_effects: false,
    enable_service_mode: false,
    enable_activity_notifications: true,
    profile_file_opener: { type: 'system_default' },
    enable_auto_launch: configured,
    enable_silent_start: false,
    enable_system_proxy: configured,
    enable_proxy_guard: false,
    system_proxy_bypass: DEFAULT_BYPASS,
    proxy_guard_interval: 30,
    theme_color: '#3e64a7',
    theme_variant: 'tonal_spot',
    theme_contrast_level: null,
    theme_spec_version: '2025',
    core: 'mihomo',
    core_run_intent: configured ? 'running' : 'stopped',
    hotkeys: configured
      ? [
          'toggle_system_proxy,Control+Shift+P',
          'toggle_tun_mode,Control+Shift+T',
          'open_or_close_dashboard,Control+Shift+D',
        ]
      : [],
    hotkey_toast: true,
    default_latency_test: 'https://www.gstatic.com/generate_204',
    default_latency_timeout_ms: 5000,
    enable_builtin_enhanced: true,
    proxy_layout_column: 0,
    max_log_files: 7,
    max_log_file_size: 10,
    enable_auto_check_update: true,
    enable_auto_download_update: false,
    release_channel: null,
    nightly_exit_channel: null,
    update_sources: ['nyanpasu', 'github'],
    tray_selector_mode: 'normal',
    always_on_top: false,
    tray_menu_mode: 'native',
    tray_left_click_action: 'open_app',
    tray_normal_icon_tone: 'auto',
    window_close: {
      global: 'destroy',
      main: 'inherit',
      editor: 'inherit',
      tray_menu: 'inherit',
    },
    section_open: {
      global: 'main',
      dashboard: 'inherit',
      proxies: 'inherit',
      profiles: 'inherit',
      connections: 'inherit',
      topology: 'inherit',
      rules: 'inherit',
      logs: 'inherit',
      settings: 'inherit',
      providers: 'inherit',
    },
    network_statistic_widget: { kind: 'disabled' },
    network_statistic_widget_style: 'numbers',
    network_statistic_widget_logo: { follow_state: true, source: 'tray' },
    traffic_retention: '30d',
    remote_access: {
      http: {
        enabled: false,
        auth: 'required',
        listen: 'local',
        lan_allow: [],
        port: null,
        serve_webui: false,
        anonymous_permissions: {},
        tls: 'http',
      },
      local_socket: { enabled: false },
    },
    enable_local_ip_probe: true,
    stun_servers: [
      {
        host: 'stun.example.com',
        port: 3478,
        enabled: true,
        capabilities: {
          udp: { ipv4: true, ipv6: true },
          tcp: { ipv4: true, ipv6: false },
        },
        builtin: true,
      },
    ],
    ip_lookup_providers: ['ip_sb', 'ipify'],
    network_automation: {
      enabled: false,
      default_actions: {
        system_proxy: 'keep',
        tun: 'keep',
        transparent_proxy: 'keep',
      },
      rules: [],
    },
    enable_tray_text: false,
    enable_tray_traffic: false,
    use_legacy_ui: false,
    enable_macos_colored_icons: false,
  }
}

function createClashConfig(): ClashConfig_Serialize {
  return {
    overrides: {
      'log-level': 'info',
      'allow-lan': false,
      mode: 'rule',
      secret: '',
      'unified-delay': { kind: 'managed', value: true },
      'tcp-concurrent': { kind: 'managed', value: true },
      ipv6: { kind: 'managed', value: false },
    },
    enable_tun_mode: false,
    tun: { 'auto-route': { kind: 'managed', value: true } },
    web_ui_list: [
      'https://metacubex.github.io/metacubexd/#/setup?http=true&hostname=%host&port=%port&secret=%secret',
    ],
    enable_clash_fields: true,
    expand_include_all: true,
    external_controller: {
      host: '127.0.0.1',
      port: { kind: 'allow_fallback', start_port: 9090 },
    },
    clash_control_channel: 'prefer_ipc',
    clash_ipc_disable_http_controller: false,
    mixed_port: { kind: 'allow_fallback', start_port: 7890 },
    socks_port: null,
    http_port: null,
    redir_port: null,
    tproxy_port: null,
    transparent_proxy: {
      mode: 'disabled',
      local: false,
      interfaces: [],
      ipv6: false,
    },
    break_connection: {
      on_proxy_change: 'proxy_group',
      on_profile_change: true,
      on_mode_change: false,
    },
    tun_stack: 'mixed',
    tun_mips: { congestion_controller: null },
    dns_control: 'nyanpasu',
    dns: {
      enable: true,
      listen: null,
      ipv6: false,
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      'fake-ip-range6': null,
      'fake-ip-filter-mode': 'blacklist',
      'fake-ip-filter': ['*.lan', 'localhost.ptlogin2.qq.com'],
      'use-hosts': true,
      'use-system-hosts': true,
      'respect-rules': false,
      'prefer-h3': false,
      'default-nameserver': ['223.5.5.5', '119.29.29.29'],
      nameserver: [
        'https://dns.example.com/dns-query',
        'https://doh.example.net/dns-query',
      ],
      fallback: [],
      'proxy-server-nameserver': ['https://dns.example.com/dns-query'],
      'direct-nameserver': [],
      'direct-nameserver-follow-policy': false,
      'nameserver-policy': {},
      'fallback-filter': {
        geoip: true,
        'geoip-code': 'CN',
        ipcidr: ['240.0.0.0/4'],
        domain: [],
        geosite: [],
      },
      extra: {},
    },
    hosts_control: 'nyanpasu',
    hosts: { 'router.lan': '192.168.1.1' },
  }
}

export type ServiceCondition =
  'running' | 'stopped' | 'not_installed' | 'failed'

/** The system service in one of the states its settings page tells apart. */
export function createService(
  condition: ServiceCondition,
  now: number,
): ServiceStatusInfo_Serialize {
  const base = { name: 'nyanpasu-service', server: null, restart_attempts: 0 }
  switch (condition) {
    case 'running':
      return {
        ...base,
        version: DEMO_APP_VERSION,
        status: 'running',
        server: {
          version: DEMO_APP_VERSION,
          core_infos: {
            type: { clash: 'mihomo' },
            state: 'Running',
            state_changed_at: Math.floor(now / 1000) - 3600,
            config_path: '/var/lib/nyanpasu-service/clash-config.yaml',
          },
          runtime_infos: {
            service_data_dir: '/var/lib/nyanpasu-service',
            service_config_dir: '/etc/nyanpasu-service',
            nyanpasu_config_dir: '/home/demo/.config/clash-nyanpasu',
            nyanpasu_data_dir: '/home/demo/.local/share/clash-nyanpasu',
          },
        },
        compat: { kind: 'compatible', server_version: DEMO_APP_VERSION },
        phase: 'ready',
      }
    case 'stopped':
      return {
        ...base,
        version: DEMO_APP_VERSION,
        status: 'stopped',
        compat: { kind: 'unknown' },
        phase: 'daemon_stopped',
      }
    case 'failed':
      return {
        ...base,
        version: DEMO_APP_VERSION,
        status: 'stopped',
        compat: { kind: 'unknown' },
        phase: 'exhausted',
        restart_attempts: 5,
      }
    case 'not_installed':
      return {
        ...base,
        version: '',
        status: 'not_installed',
        compat: { kind: 'unknown' },
        phase: 'not_installed',
      }
  }
}

function createUpdate(
  scenario: DemoScenario,
  now: number,
): AppUpdateSnapshot_Serialize {
  const failed = scenario === 'error'
  return {
    revision: 1,
    phase: failed ? 'failed' : 'up_to_date',
    core_compatibility: null,
    release: null,
    downloaded: 0,
    total: null,
    speed: null,
    source: null,
    error: failed ? 'Could not reach the update server.' : null,
    last_checked_at: new Date(now - 10 * 60_000).toISOString(),
    supported: true,
    endpoints: ['https://updates.example.com/'],
  }
}

function createBackups(
  scenario: DemoScenario,
  now: number,
): ConfigBackupEntry_Serialize[] {
  if (scenario === 'empty') return []
  return [
    {
      name: 'backup-2026-12-28-103000',
      origin: { type: 'manual' },
      created_at_ms: now - 2 * 24 * 60 * 60 * 1000,
      app_version: DEMO_APP_VERSION,
      bytes: 184_320,
      pruned_next: false,
    },
    {
      name: 'migration-2.0.0-to-2.0.1',
      origin: { type: 'migration', from: '2.0.0', target: DEMO_APP_VERSION },
      created_at_ms: now - 9 * 24 * 60 * 60 * 1000,
      app_version: '2.0.0',
      bytes: 162_816,
      pruned_next: false,
    },
  ]
}

function createActivity(
  notificationsEnabled: boolean,
): ActivitySnapshot_Serialize {
  return {
    epoch: 'demo-epoch-1',
    revision: '1',
    notices: [],
    tasks: [],
    history: [],
    read_through: '1',
    dismissed: [],
    notifications_enabled: notificationsEnabled,
  }
}

export function createAppState(
  _random: MockRandom,
  now: number,
  scenario: DemoScenario,
  initialLanguage: I18nLanguage_Serialize = 'en',
): AppState {
  const config = createAppConfig(scenario !== 'empty', initialLanguage)
  config.enable_service_mode = scenario === 'default'
  return {
    config,
    clashConfig: createClashConfig(),
    storage: {},
    storageRevision: 0,
    sourceVersions: { application: 1, clash: 1 },
    service: createService(
      scenario === 'default'
        ? 'running'
        : scenario === 'error'
          ? 'failed'
          : 'not_installed',
      now,
    ),
    update: createUpdate(scenario, now),
    backups: createBackups(scenario, now),
    activity: createActivity(config.enable_activity_notifications),
    osProxy: { host: '127.0.0.1', port: 7890 },
  }
}
