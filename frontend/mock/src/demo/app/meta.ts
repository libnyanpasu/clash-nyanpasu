import { HTTP_COMMANDS } from '@nyanpasu/rpc'
import type {
  DescribedCommand,
  I18nLanguage_Deserialize,
  I18nLanguage_Serialize,
  RpcDescribeResponse_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { commitConfig } from './outcome'
import { DEMO_APP_VERSION } from './state'

/**
 * Desktop-only commands that the web demo mocks in-page so `canCall(...)`-gated
 * controls (Activity Center, Core Manager, Storage & Backups, Integrations,
 * Meow views, STUN probes) remain interactive.
 *
 * `report_issue` and `open_candidate_config_window` stay excluded so the UI
 * falls back to opening the repository issue chooser in a browser tab.
 */
const DEMO_EXTRA_COMMANDS: readonly Omit<DescribedCommand, 'allowed'>[] = [
  {
    name: 'get_activity',
    effect: 'query',
    permission: { resource: 'system', access: 'read' },
    sensitive: false,
  },
  {
    name: 'mark_activity_read',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'dismiss_notice',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'clear_activity_history',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'restore_activity_history',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'set_activity_notifications',
    effect: 'mutation',
    permission: { resource: 'settings', access: 'write' },
    sensitive: false,
  },
  {
    name: 'cancel_task',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'retry_task',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'refresh_core_catalog',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'update_core',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'restart_sidecar',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'set_remote_access',
    effect: 'mutation',
    permission: { resource: 'remote', access: 'write' },
    sensitive: false,
  },
  {
    name: 'get_storage_locations',
    effect: 'query',
    permission: { resource: 'system', access: 'read' },
    sensitive: true,
  },
  {
    name: 'measure_storage_usage',
    effect: 'mutation',
    permission: { resource: 'system', access: 'read' },
    sensitive: true,
  },
  {
    name: 'get_storage_relocation',
    effect: 'query',
    permission: { resource: 'system', access: 'read' },
    sensitive: true,
  },
  {
    name: 'list_config_backups',
    effect: 'query',
    permission: { resource: 'system', access: 'read' },
    sensitive: false,
  },
  {
    name: 'create_config_backup',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'delete_config_backup',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'open_config_backup',
    effect: 'mutation',
    permission: { resource: 'system', access: 'read' },
    sensitive: true,
  },
  {
    name: 'query_meow_logbook',
    effect: 'query',
    permission: { resource: 'logs', access: 'read' },
    sensitive: true,
  },
  {
    name: 'get_meow_statistics',
    effect: 'query',
    permission: { resource: 'traffic', access: 'read' },
    sensitive: false,
  },
  {
    name: 'query_meow_traffic_ledger',
    effect: 'query',
    permission: { resource: 'traffic', access: 'read' },
    sensitive: true,
  },
  {
    name: 'test_stun_server',
    effect: 'mutation',
    permission: { resource: 'system', access: 'write' },
    sensitive: false,
  },
  {
    name: 'collect_logs',
    effect: 'mutation',
    permission: { resource: 'logs', access: 'read' },
    sensitive: true,
  },
]

function buildDemoCommands(): DescribedCommand[] {
  const map = new Map<string, DescribedCommand>()
  for (const command of HTTP_COMMANDS) {
    map.set(command.name, {
      name: command.name,
      effect: command.effect,
      permission: command.permission,
      sensitive: command.sensitive,
      allowed: true,
    })
  }
  for (const command of DEMO_EXTRA_COMMANDS) {
    map.set(command.name, { ...command, allowed: true })
  }
  return [...map.values()]
}

const DEMO_COMMANDS = buildDemoCommands()

/** Static owner `rpc_describe` snapshot for the web demo runtime. */
export function createDemoDescribeSnapshot(): RpcDescribeResponse_Serialize {
  return {
    protocol: 2,
    server: { kind: 'desktop', version: DEMO_APP_VERSION, host: 'generic' },
    transport: 'desktop',
    principal: { kind: 'desktop', window: 'main' },
    role: 'owner',
    permissions: {
      meta: 'read',
      proxy: 'write',
      profile: 'write',
      settings: 'write',
      system: 'write',
      logs: 'write',
      traffic: 'write',
      remote: 'write',
    },
    commands: structuredClone(DEMO_COMMANDS),
  }
}

function normalizeLanguage(
  language: I18nLanguage_Deserialize,
): I18nLanguage_Serialize {
  const lower = language.toLowerCase()
  return (lower === 'en-us' ? 'en' : lower) as I18nLanguage_Serialize
}

export const metaHandlers: MockHandlers<DemoWorld> = {
  rpcDescribe: () => createDemoDescribeSnapshot(),
  getUsageNoticeRequired: () => false,
  getFirstRunStatus: ({ now }) => ({
    notice: {
      kind: 'accepted',
      revision: 1,
      accepted_at: new Date(now()).toISOString(),
    },
  }),
  acceptUsageNotice: (context, revision, language) => {
    context.world.app.config.first_run = {
      notice: {
        revision,
        language: normalizeLanguage(language),
        accepted_at: new Date(context.now()).toISOString(),
        app_version: DEMO_APP_VERSION,
      },
    }
    return commitConfig(context, 'application')
  },
}
