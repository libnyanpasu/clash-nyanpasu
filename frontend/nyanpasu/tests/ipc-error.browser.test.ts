import { expect, test } from 'vitest'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import {
  candidateSnapshotId,
  degradationCandidateId,
  degradationReasonMessage,
  effectFailureMessage,
  ipcErrorMessage,
  publicDegradationReasonMessage,
} from '@/utils/ipc-error'
import { RpcFailure } from '@nyanpasu/rpc'
import type {
  ClashReadError,
  ConfigError,
  CoreLogReadError,
  EffectsError,
  HttpServerControlError,
  IpcError,
  OsProxyError,
  ProfilesError,
  ProfileSyncReadError,
  RemoteAccessError,
  RuntimeError,
  RuntimeError_Deserialize,
  ScriptOperation,
  ScriptRuntime,
  StorageOperationError,
  SystemDnsError,
} from '@nyanpasu/rpc/types'
import enMessages from '../messages/en.json'
import jaMessages from '../messages/ja.json'
import koMessages from '../messages/ko.json'
import ruMessages from '../messages/ru.json'
import zhCnMessages from '../messages/zh-cn.json'
import zhTwMessages from '../messages/zh-tw.json'

const profiles = (error: ProfilesError): IpcError => ({
  kind: { domain: 'profiles', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const runtime = (error: RuntimeError): IpcError => ({
  kind: { domain: 'runtime', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const config = (error: ConfigError): IpcError => ({
  kind: { domain: 'config', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const storage = (error: StorageOperationError): IpcError => ({
  kind: { domain: 'storage', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const systemDns = (error: SystemDnsError): IpcError => ({
  kind: { domain: 'system_dns', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const systemProxy = (error: OsProxyError): IpcError => ({
  kind: { domain: 'system_proxy', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const effects = (error: EffectsError): IpcError => ({
  kind: { domain: 'effects', error },
  message: 'the backend text',
  detail: 'the backend text: caused by',
})

const uid = 'p1'

test('an unclassified error shows the backend message', () => {
  expect(
    ipcErrorMessage({
      kind: { domain: 'unknown' },
      message: 'the backend text',
      detail: '',
    }),
  ).toBe('the backend text')
})

test('a profiles error is localized with the context it carries', () => {
  expect(ipcErrorMessage(profiles({ kind: 'profile_not_found', uid }))).toBe(
    m.error_profiles_profile_not_found(),
  )
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'profile_in_use',
        uid,
        referrers: ['a', 'b'],
        global_transforms: false,
      }),
    ),
  ).toBe(m.error_profiles_profile_in_use_by_profiles({ count: 2 }))
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'profile_in_use',
        uid,
        referrers: [],
        global_transforms: true,
      }),
    ),
  ).toBe(m.error_profiles_profile_in_use_by_selection())
})

test('a failed download names the host and the status but not the token', () => {
  const url = 'https://sub.example.com:8443/api/v1?token=secret'
  const status = ipcErrorMessage(
    profiles({
      kind: 'fetch_subscription',
      url,
      source: { kind: 'subscription_http_status', status: 404 },
    }),
  )
  expect(status).toBe(
    m.error_profiles_fetch_subscription_status({
      host: 'sub.example.com:8443',
      status: 404,
    }),
  )
  expect(status).not.toContain('secret')

  expect(
    ipcErrorMessage(
      profiles({
        kind: 'fetch_subscription',
        url,
        source: { kind: 'request_subscription' },
      }),
    ),
  ).toBe(
    m.error_profiles_fetch_subscription_failed({
      host: 'sub.example.com:8443',
    }),
  )
})

test('a rejected download says what is wrong with the content', () => {
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'profile_content_rejected',
        source: { kind: 'missing_proxies' },
      }),
    ),
  ).toBe(m.error_profiles_content_missing_proxies())
})

test('a storage failure tells an unsafe path from an unreadable file', () => {
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'materialization',
        operation: 'prepare_file_first',
        source: { kind: 'reserved_path', path: '.profile-materialization-v1' },
      }),
    ),
  ).toBe(m.error_profiles_storage_unsafe_path())
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'materialization',
        operation: 'prepare_file_first',
        source: { kind: 'write_file', path: 'a.yaml' },
      }),
    ),
  ).toBe(m.error_profiles_storage_failed())
  expect(
    ipcErrorMessage(
      profiles({
        kind: 'read_external_profile',
        target: '/home/u/a.yaml',
        source: { kind: 'read_file', path: '/home/u/a.yaml' },
      }),
    ),
  ).toBe(m.error_profiles_read_external_profile({ path: '/home/u/a.yaml' }))
})

test('an aborted commit localizes the write or validation failure', () => {
  const commit = (
    source: Extract<ProfilesError, { kind: 'commit' }>['source'],
  ) =>
    ipcErrorMessage(profiles({ kind: 'commit', uid: null, path: null, source }))

  expect(commit({ kind: 'write_config' })).toBe(m.error_commit_write_config())
  expect(commit({ kind: 'recover_after_write_failure' })).toBe(
    m.error_commit_recover_after_write_failure(),
  )
  expect(
    commit({
      kind: 'runtime_refused',
      errors: [
        { kind: 'core_rejected_config', core_kind: null, message: 'invalid' },
      ],
    }),
  ).toBe(
    `The core rejected this configuration, so the change was not saved: ${m.error_runtime_core_rejected_config()}`,
  )
  expect(
    commit({
      kind: 'runtime_failed',
      errors: [
        {
          kind: 'check_unavailable',
          reason: {
            cause: 'backend',
            kind: null,
            message: 'offline',
            retryable: true,
          },
        },
      ],
    }),
  ).toBe(
    `The change could not be checked against the core, so it was not saved: ${m.error_runtime_check_unavailable()}`,
  )
})

const coreFailure = {
  kind: null,
  message: 'unreachable',
  retryable: true,
  operation_id: null,
}

test('a core operation names what failed and why the core refused it', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'apply_runtime',
        failure: {
          kind: 'apply_failed',
          message: 'kept the previous revision',
          retryable: false,
          operation_id: null,
        },
      }),
    ),
  ).toBe(
    `${m.error_runtime_apply_runtime()} (${m.error_runtime_core_reason_apply_failed()})`,
  )
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'stop_service',
        failure: {
          kind: null,
          message: 'service stop failed',
          retryable: true,
          operation_id: null,
        },
      }),
    ),
  ).toBe(m.error_runtime_stop_service())
})

test('service operations omit backend_unavailable while keeping specific reasons', () => {
  const services = [
    ['install_service', m.error_runtime_install_service()],
    ['start_service', m.error_runtime_start_service()],
    ['stop_service', m.error_runtime_stop_service()],
    ['restart_service', m.error_runtime_restart_service()],
    ['update_service', m.error_runtime_update_service()],
    ['uninstall_service', m.error_runtime_uninstall_service()],
  ] as const

  for (const [kind, label] of services) {
    expect(
      ipcErrorMessage(
        runtime({
          kind,
          failure: {
            kind: 'backend_unavailable',
            message: 'the service command failed, exit code: Some(1)',
            retryable: true,
            operation_id: null,
          },
        }),
      ),
    ).toBe(label)
    expect(
      ipcErrorMessage({
        kind: {
          domain: 'public',
          error: {
            domain: 'runtime',
            error: { kind, core_kind: 'backend_unavailable' },
          },
        },
        message: 'service operation failed',
      }),
    ).toBe(label)
    expect(
      ipcErrorMessage(
        runtime({
          kind,
          failure: {
            kind: 'operation_conflict',
            message: 'busy',
            retryable: true,
            operation_id: null,
          },
        }),
      ),
    ).toBe(`${label} (${m.error_runtime_core_reason_operation_conflict()})`)
    expect(
      ipcErrorMessage({
        kind: {
          domain: 'public',
          error: {
            domain: 'runtime',
            error: { kind, core_kind: 'operation_conflict' },
          },
        },
        message: 'service operation failed',
      }),
    ).toBe(`${label} (${m.error_runtime_core_reason_operation_conflict()})`)
  }

  // Non-service core operations still report backend_unavailable.
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'apply_runtime',
        failure: {
          kind: 'backend_unavailable',
          message: 'offline',
          retryable: true,
          operation_id: null,
        },
      }),
    ),
  ).toBe(
    `${m.error_runtime_apply_runtime()} (${m.error_runtime_core_reason_backend_unavailable()})`,
  )
})

test('transparent proxy failures are localized in config, build, and effect status', () => {
  const validation = { kind: 'unsupported_target' } as const

  expect(
    ipcErrorMessage(
      runtime({
        kind: 'build_runtime',
        source: { kind: 'validate_transparent_proxy', source: validation },
      }),
    ),
  ).toBe(m.error_transparent_proxy_unsupported_target())

  expect(
    ipcErrorMessage(
      runtime({
        kind: 'build_runtime',
        source: { kind: 'transparent_proxy_requires_service_mode' },
      }),
    ),
  ).toBe(m.settings_clash_transparent_proxy_service_mode_required())

  expect(
    ipcErrorMessage(
      config({ kind: 'invalid_transparent_proxy', source: validation }),
    ),
  ).toBe(m.error_transparent_proxy_unsupported_target())

  expect(
    ipcErrorMessage(
      config({ kind: 'transparent_proxy_requires_service_mode' }),
    ),
  ).toBe(m.settings_clash_transparent_proxy_service_mode_required())

  expect(effectFailureMessage('transparent_proxy_failed')).toBe(
    m.effect_failure_transparent_proxy_failed(),
  )
})

test('a transparent listener port conflict names both listeners and the port', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'resolve_port',
        source: {
          kind: 'port_conflict',
          first: 'redir',
          second: 'tproxy',
          port: 7893,
        },
      }),
    ),
  ).toBe(
    m.error_runtime_ports_conflict({
      first: m.settings_clash_settings_redir_port_label(),
      second: m.settings_clash_settings_tproxy_port_label(),
      port: 7893,
    }),
  )
})

test('unavailable native storage is explained for operations and refused mutations', () => {
  const reason = m.error_runtime_core_reason_native_store_unavailable()
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'apply_runtime',
        failure: {
          kind: 'native_store_unavailable',
          message: 'native storage failed',
          retryable: false,
          operation_id: null,
        },
      }),
    ),
  ).toBe(`${m.error_runtime_apply_runtime()} (${reason})`)
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'core_rejected_config',
        core_kind: 'native_store_unavailable',
        message: 'native storage failed',
        candidate_snapshot_id: 'ckR8l5YdA2m0Pv3qT9sWx',
      }),
    ),
  ).toBe(`${m.error_runtime_core_rejected_config()} (${reason})`)
})

test('a committed configuration waiting for runtime has its own message', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'configuration_not_in_effect',
        reason: 'waiting for a stable runtime',
      }),
    ),
  ).toBe('The core is not ready to apply the configuration yet.')
  expect(ipcErrorMessage(runtime({ kind: 'shutting_down' }))).toBe(
    m.error_runtime_shutting_down(),
  )
})

test('a refused mutation says what the runtime lacked or rejected', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'core_rejected_config',
        core_kind: 'config_check_failed',
        message: 'unknown proxy type',
        candidate_snapshot_id: 'nH6r4Qc8K2t7Vz1sM9pLa',
      }),
    ),
  ).toBe(
    `${m.error_runtime_core_rejected_config()} (${m.error_runtime_core_reason_config_check_failed()})`,
  )
  expect(
    ipcErrorMessage(
      runtime({ kind: 'move_host', host: 'service', failure: coreFailure }),
    ),
  ).toBe(m.error_runtime_move_host({ host: m.error_runtime_host_service() }))
})

test('a failed build names the profile or the transform', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'build_runtime',
        source: {
          kind: 'run_pipeline',
          source: { kind: 'selected_profile_not_found', profile: 'p1' },
        },
      }),
    ),
  ).toBe(m.error_runtime_build_selected_profile_not_found({ profile: 'p1' }))
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'build_runtime',
        source: {
          kind: 'transforms_failed',
          logs: [],
          failures: [
            { kind: 'profile', id: 't1' },
            { kind: 'builtin', name: 'config_fixer' },
          ],
        },
      }),
    ),
  ).toBe(m.error_runtime_build_transforms_failed({ names: 't1, config_fixer' }))
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'build_runtime',
        source: {
          kind: 'unsupported_config_values',
          values: [
            {
              path: 'tun.stack',
              value: 'mixed',
              supported: ['system', 'gvisor'],
            },
          ],
        },
      }),
    ),
  ).toBe(
    m.error_runtime_build_unsupported_config_value({
      path: 'tun.stack',
      value: 'mixed',
      supported: 'system, gvisor',
    }),
  )
})

test('a port in use names the port, and a missing one names the field', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'resolve_port',
        source: {
          kind: 'resolve_port',
          field: 'mixed',
          source: { kind: 'port_not_available', port: 7890 },
        },
      }),
    ),
  ).toBe(m.error_runtime_port_in_use({ port: 7890 }))
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'resolve_port',
        source: {
          kind: 'resolve_port',
          field: 'external_controller',
          source: { kind: 'no_open_port' },
        },
      }),
    ),
  ).toBe(
    m.error_runtime_no_open_port({
      field: m.error_runtime_port_field_external_controller(),
    }),
  )
})

test('a missing core binary names the core', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'resolve_core_binary',
        source: { kind: 'find_core_binary', core: 'mihomo' },
      }),
    ),
  ).toBe(m.error_runtime_find_core_binary({ core: 'mihomo' }))
})

test('a degradation localizes its reason, and a runtime cause through the runtime message', () => {
  expect(
    degradationReasonMessage({
      code: 'service_stop_failed',
      cause: { kind: 'shutting_down' },
    }),
  ).toBe(m.error_runtime_shutting_down())
  expect(
    degradationReasonMessage({
      code: 'runtime_deferred',
      cause: {
        kind: 'configuration_not_in_effect',
        reason: 'waiting for a stable runtime',
      },
    }),
  ).toBe(
    'The change was saved but is not in effect: The core is not ready to apply the configuration yet.',
  )
  expect(
    degradationReasonMessage({
      code: 'proxy_interruption_failed',
      cause: 'timeout',
    }),
  ).toBe(m.mutation_degradation_reason_interruption_failed())
  expect(
    degradationReasonMessage({
      code: 'profile_auto_activation_failed',
      profile: uid,
      cause: { kind: 'shutting_down' },
    }),
  ).toBe(
    m.mutation_degradation_reason_profile_auto_activation_failed({
      reason: m.error_profiles_shutting_down(),
    }),
  )
})

test('a rejected hotkey list names the shortcut that was wrong', () => {
  const rejected = (
    source: Extract<ConfigError, { kind: 'validate_hotkeys' }>['source'],
  ) => ipcErrorMessage(config({ kind: 'validate_hotkeys', source }))

  expect(rejected({ kind: 'malformed_entry', entry: 'toggle_tun_mode' })).toBe(
    m.error_config_hotkey_malformed_entry({ entry: 'toggle_tun_mode' }),
  )
  expect(rejected({ kind: 'missing_super_key', accelerator: 'Q' })).toBe(
    m.error_config_hotkey_missing_super_key({ accelerator: 'Q' }),
  )
  expect(
    rejected({
      kind: 'duplicate_accelerator',
      accelerator: 'Control+Q',
      first: 'enable_tun_mode',
      second: 'disable_tun_mode',
    }),
  ).toBe(
    m.error_config_hotkey_duplicate_accelerator({
      accelerator: 'Control+Q',
      first: m.settings_nyanpasu_hotkey_enable_tun_mode(),
      second: m.settings_nyanpasu_hotkey_disable_tun_mode(),
    }),
  )
})

test('a configuration change that was not committed names its failure', () => {
  expect(
    ipcErrorMessage(
      config({
        kind: 'commit',
        domain: 'clash',
        source: { kind: 'write_config' },
      }),
    ),
  ).toBe(m.error_commit_write_config())
  expect(
    ipcErrorMessage(
      config({
        kind: 'version_conflict',
        domain: 'application',
        expected: 1,
        actual: 2,
      }),
    ),
  ).toBe(m.error_config_version_conflict())
  expect(
    ipcErrorMessage(config({ kind: 'leave_nightly_channel', to: 'stable' })),
  ).toBe(m.error_config_leave_nightly_channel())
})

test('a storage failure tells an unopenable database from unreadable data', () => {
  expect(
    ipcErrorMessage(storage({ kind: 'open_database', path: 'storage.redb' })),
  ).toBe(m.error_storage_open())
  expect(
    ipcErrorMessage(storage({ kind: 'inspect_database', path: 'storage.db' })),
  ).toBe(m.error_storage_open())
  expect(ipcErrorMessage(storage({ kind: 'preserve_database' }))).toBe(
    m.error_storage_open(),
  )
  expect(
    ipcErrorMessage(storage({ kind: 'read_item', key: 'web:theme' })),
  ).toBe(m.error_storage_access())
  expect(
    ipcErrorMessage(storage({ kind: 'decode_value', key: 'web:theme' })),
  ).toBe(m.error_storage_invalid_value())
})

test('a failed DNS flush names the command and its exit code', () => {
  expect(
    ipcErrorMessage(
      systemDns({ kind: 'flush_rejected', command: 'ipconfig.exe', code: 5 }),
    ),
  ).toBe(
    m.error_system_dns_flush_rejected({ command: 'ipconfig.exe', code: 5 }),
  )
  expect(
    ipcErrorMessage(
      systemDns({
        kind: 'flush_rejected',
        command: 'ipconfig.exe',
        code: null,
      }),
    ),
  ).toBe(
    m.error_system_dns_flush_rejected({ command: 'ipconfig.exe', code: '-' }),
  )
})

test('an effect failure is localized by its code', () => {
  expect(effectFailureMessage('system_proxy_apply_failed')).toBe(
    m.effect_failure_system_proxy_apply_failed(),
  )
  expect(effectFailureMessage('hotkey_partial_registration')).toBe(
    m.effect_failure_hotkey_partial_registration(),
  )
})

test('a failed system proxy write names the address it was going to', () => {
  expect(
    ipcErrorMessage(
      systemProxy({
        kind: 'write_os_proxy',
        enable: true,
        host: '127.0.0.1',
        port: 7890,
      }),
    ),
  ).toBe(m.error_system_proxy_write_os_proxy({ host: '127.0.0.1', port: 7890 }))
  expect(ipcErrorMessage(systemProxy({ kind: 'read_os_proxy' }))).toBe(
    m.error_system_proxy_read_os_proxy(),
  )
})

test('a retry that cannot reach the effects owner says it is not running', () => {
  expect(ipcErrorMessage(effects({ kind: 'effects_stopped' }))).toBe(
    m.error_effects_stopped(),
  )
})

test('hotkey_capability_error_uses_its_message', () => {
  expect(ipcErrorMessage(config({ kind: 'validate_hotkey_capability' }))).toBe(
    m.error_config_hotkey_capability_unsupported(),
  )
})

test.each([
  ['read_status_unsupported', m.error_http_server_read_status_unsupported],
  ['change_unsupported', m.error_http_server_change_unsupported],
  ['read_status', m.error_http_server_read_status],
] satisfies [HttpServerControlError['kind'], () => string][])(
  'http_server_errors_use_their_messages: %s',
  (kind, message) => {
    expect(
      ipcErrorMessage({
        kind: { domain: 'http_server', error: { kind } },
        message: 'the backend text',
        detail: 'the backend text: caused by',
      }),
    ).toBe(message())
  },
)

test.each([
  ['settings_unavailable', m.error_clash_read_settings_unavailable],
  ['proxies_unavailable', m.error_clash_read_proxies_unavailable],
  ['unknown_group', m.error_clash_read_unknown_group],
  ['delay_test_failed', m.error_clash_read_delay_test_failed],
  ['version_unavailable', m.error_clash_read_version_unavailable],
  ['rules_unavailable', m.error_clash_read_rules_unavailable],
  ['rule_providers_unavailable', m.error_clash_read_rule_providers_unavailable],
  [
    'proxy_providers_unavailable',
    m.error_clash_read_proxy_providers_unavailable,
  ],
  ['streams_unavailable', m.error_clash_read_streams_unavailable],
] satisfies [ClashReadError['kind'], () => string][])(
  'clash_read_errors_use_their_messages: %s',
  (kind, message) => {
    expect(
      ipcErrorMessage({
        kind: { domain: 'clash_read', error: { kind } },
        message: 'the backend text',
        detail: 'SettingsUnavailable',
      }),
    ).toBe(message())
  },
)

test.each([
  ['invalid_request', m.error_core_log_read_invalid_request],
  ['cursor_expired', m.error_core_log_read_cursor_expired],
  ['record_gone', m.error_core_log_read_record_gone],
  ['too_large', m.error_core_log_read_too_large],
  ['unavailable', m.error_core_log_read_unavailable],
] satisfies [CoreLogReadError['kind'], () => string][])(
  'core_log_read_errors_use_their_messages: %s',
  (kind, message) => {
    expect(
      ipcErrorMessage({
        kind: { domain: 'core_log_read', error: { kind } },
        message: 'the backend text',
        detail: 'Unavailable',
      }),
    ).toBe(message())
  },
)

test.each([
  ['unknown_profile', m.error_profile_sync_read_unknown_profile],
  ['not_remote', m.error_profile_sync_read_not_remote],
  ['invalid_cursor', m.error_profile_sync_read_invalid_cursor],
  ['unavailable', m.error_profile_sync_read_unavailable],
] satisfies [ProfileSyncReadError['kind'], () => string][])(
  'profile_sync_read_errors_use_their_messages: %s',
  (kind, message) => {
    expect(
      ipcErrorMessage({
        kind: { domain: 'profile_sync_read', error: { kind } },
        message: 'the backend text',
        detail: 'Unavailable',
      }),
    ).toBe(message())
  },
)

test('presentation_unsupported_uses_its_message', () => {
  expect(effectFailureMessage('presentation_unsupported')).toBe(
    m.effect_failure_presentation_unsupported(),
  )
})

test('dns_elevation_refusal_uses_the_elevation_message', () => {
  expect(
    ipcErrorMessage(
      systemDns({
        kind: 'authorize_dns_flush',
        source: {
          kind: 'authorize_elevation',
          operation: { kind: 'dns_flush' },
        },
      }),
    ),
  ).toBe(m.error_elevation_authorize())
})

test('a local core commit with a pending service confirmation is reported separately', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'install_core_binary',
        source: { kind: 'service', core: 'mihomo', committed: true },
      }),
    ),
  ).toBe(m.error_runtime_core_service_pending())
})

test('a failed core verification prompts a fresh download', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'install_core_binary',
        source: { kind: 'invalid_record', core: 'mihomo' },
      }),
    ),
  ).toBe(m.error_runtime_core_invalid_record())
})

test('a full disk names the space a core needs', () => {
  expect(
    ipcErrorMessage(
      runtime({
        kind: 'install_core_binary',
        source: {
          kind: 'insufficient_space',
          core: 'mihomo',
          required: 48 * 1024 * 1024,
          available: 1024 * 1024,
        },
      }),
    ),
  ).toBe(
    m.error_runtime_install_core_binary_space({
      core: 'mihomo',
      required: formatBytes(48 * 1024 * 1024),
      available: formatBytes(1024 * 1024),
    }),
  )
})

const scriptOperations: ScriptOperation[] = [
  'transform',
  'item_predicate',
  'item_expression',
]
const scriptRuntimes: ScriptRuntime[] = ['javascript', 'lua']

test.each(
  scriptRuntimes.flatMap((engine) =>
    scriptOperations.map((operation) => ({ engine, operation })),
  ),
)(
  'script_engine_unavailable_uses_its_message ($engine, $operation)',
  ({ engine, operation }) => {
    const error: RuntimeError = {
      kind: 'build_runtime',
      source: {
        kind: 'run_pipeline',
        source: {
          kind: 'execute_script',
          source: { kind: 'start_engine', runtime: engine, operation },
        },
      },
    }
    for (const messages of [
      enMessages,
      jaMessages,
      koMessages,
      ruMessages,
      zhCnMessages,
      zhTwMessages,
    ]) {
      expect(messages.error_runtime_script_start_engine).toContain('{runtime}')
      expect(messages.error_runtime_script_start_engine).toContain(
        '{operation}',
      )
    }
    const message = m.error_runtime_script_start_engine({
      runtime: engine,
      operation,
    })
    expect(message).toContain(engine)
    expect(message).toContain(operation)
    expect(ipcErrorMessage(runtime(error))).toBe(message)
    const source = {
      kind: 'runtime_refused' as const,
      errors: [error],
    }
    const expected = m.error_commit_runtime_refused({ reason: message })
    expect(
      ipcErrorMessage(
        config({ kind: 'commit', domain: 'application', source }),
      ),
    ).toBe(expected)
    expect(
      ipcErrorMessage(
        profiles({ kind: 'commit', uid: 'p1', path: 'p1.yaml', source }),
      ),
    ).toBe(expected)
  },
)

test.each([
  [{ kind: 'port_zero' }, m.error_config_remote_access_port_zero()],
  [
    { kind: 'anonymous_beyond_operator', resource: 'system', access: 'write' },
    m.error_config_remote_access_anonymous_beyond_operator_permission({
      permission: 'system:write',
    }),
  ],
  [
    { kind: 'use_dedicated_command' },
    m.error_config_remote_access_use_dedicated_command(),
  ],
] satisfies [RemoteAccessError, string][])(
  'remote_access_config_errors_use_their_messages: %o',
  (reason, expected) => {
    expect(
      ipcErrorMessage({
        kind: {
          domain: 'config',
          error: { kind: 'invalid_remote_access', reason },
        },
        message: 'the backend text',
        detail: 'the backend text: caused by',
      }),
    ).toBe(expected)
  },
)

test('a listener that cannot follow the settings has its own degradation message', () => {
  expect(degradationReasonMessage({ code: 'http_server_unavailable' })).toBe(
    m.mutation_degradation_reason_http_server_unavailable(),
  )
})

test('public failure envelopes localize without detail and keep the commit cause', () => {
  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'profiles',
          error: {
            kind: 'fetch_subscription',
            reason: { kind: 'subscription_http_status', status: 503 },
          },
        },
      },
      message: 'subscription request failed',
    }),
  ).toBe(m.error_public_profiles_fetch_subscription_status({ status: 503 }))

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'profiles',
          error: {
            kind: 'commit',
            source: {
              kind: 'runtime_refused',
              runtime_causes: [
                {
                  kind: 'core_rejected_config',
                  core_kind: 'invalid_config',
                },
              ],
            },
          },
        },
      },
      message: 'profile update failed',
    }),
  ).toBe(
    m.error_commit_runtime_refused({
      reason: `${m.error_runtime_core_rejected_config()} (${m.error_runtime_core_reason_invalid_config()})`,
    }),
  )

  // A refused network policy names its rules and networks, so the public form carries no reason.
  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'config',
          error: { kind: 'invalid_network_automation' },
        },
      },
      message: 'invalid configuration',
    }),
  ).toBe(m.error_public_config_invalid_network_automation())

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'runtime',
          error: {
            kind: 'build_runtime',
            source: {
              kind: 'run_pipeline',
              stage: 'execute_script',
            },
          },
        },
      },
      message: 'runtime operation failed',
      detail: null,
    }),
  ).toBe(m.error_public_runtime_build_script_failed())

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'config',
          error: {
            kind: 'validate_hotkeys',
            reason: 'duplicate_accelerator',
          },
        },
      },
      message: 'configuration operation failed',
    }),
  ).toBe(m.error_public_config_hotkey_duplicate_accelerator())

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'core_log_read',
          error: { kind: 'unavailable' },
        },
      },
      message: 'core log storage is unavailable',
    }),
  ).toBe(m.error_core_log_read_unavailable())

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'system_dns',
          error: { kind: 'flush_rejected', exit_code: 1 },
        },
      },
      message: 'system DNS operation failed',
    }),
  ).toBe(m.error_public_system_dns_flush_rejected_code({ code: 1 }))

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'system_proxy',
          error: { kind: 'write_os_proxy', enable: true, port: 7890 },
        },
      },
      message: 'system proxy operation failed',
    }),
  ).toBe(m.error_public_system_proxy_write_os_proxy())

  expect(
    ipcErrorMessage({
      kind: {
        domain: 'public',
        error: {
          domain: 'core',
          error: { kind: 'binary_not_found' },
        },
      },
      message: 'core operation failed',
    }),
  ).toBe(m.error_runtime_core_reason_binary_not_found())

  expect(
    ipcErrorMessage({
      kind: { domain: 'unknown' },
      message: 'internal error',
    }),
  ).toBe(m.error_public_internal_error())

  expect(
    ipcErrorMessage({
      kind: { domain: 'unknown' },
      message: 'internal error',
      detail: null,
    }),
  ).toBe(m.error_public_internal_error())

  expect(
    ipcErrorMessage({
      kind: { domain: 'unknown' },
      message: 'explicit host diagnostic',
      detail: 'full cause',
    }),
  ).toBe('explicit host diagnostic')
})

test('public degradation reasons localize safely without raw host diagnostics', () => {
  expect(
    publicDegradationReasonMessage({
      code: 'runtime_deferred',
      cause: { kind: 'configuration_not_in_effect' },
    }),
  ).toBe(
    m.mutation_degradation_reason_runtime_deferred({
      reason: m.error_runtime_configuration_not_in_effect(),
    }),
  )

  expect(
    publicDegradationReasonMessage({
      code: 'runtime_deferred',
      cause: { kind: 'apply_runtime', core_kind: 'binary_not_found' },
    }),
  ).toBe(
    m.mutation_degradation_reason_runtime_deferred({
      reason: `${m.error_runtime_apply_runtime()} (${m.error_runtime_core_reason_binary_not_found()})`,
    }),
  )

  expect(
    publicDegradationReasonMessage({
      code: 'profile_auto_activation_failed',
      cause: { kind: 'profile_not_found' },
    }),
  ).toBe(
    m.mutation_degradation_reason_profile_auto_activation_failed({
      reason: m.error_profiles_profile_not_found(),
    }),
  )

  expect(
    publicDegradationReasonMessage({ code: 'http_server_unavailable' }),
  ).toBe(m.mutation_degradation_reason_http_server_unavailable())

  expect(
    publicDegradationReasonMessage({ code: 'local_socket_unavailable' }),
  ).toBe(m.mutation_degradation_reason_local_socket_unavailable())
})

const appliedFailure: RuntimeError_Deserialize = {
  kind: 'apply_runtime',
  failure: { message: 'opaque', retryable: false },
  candidate_snapshot_id: 'candidate-1',
}
const keptCheck: RuntimeError_Deserialize = {
  kind: 'core_rejected_config',
  core_kind: 'config_check_failed',
  message: 'opaque core output',
  candidate_snapshot_id: 'candidate-1',
}

test('the kept candidate comes from direct and nested structured errors', () => {
  expect(candidateSnapshotId(runtime(keptCheck))).toBe('candidate-1')
  expect(candidateSnapshotId(runtime(appliedFailure))).toBe('candidate-1')
  expect(
    candidateSnapshotId(
      new RpcFailure('update_profile', {
        kind: 'application_error',
        message: 'opaque core output',
        code: 'core_rejected_config',
        retryable: false,
        operation_id: null,
        domain_error: runtime(keptCheck),
      }),
    ),
  ).toBe('candidate-1')
  const errors: RuntimeError_Deserialize[] = [
    { kind: 'shutting_down' },
    keptCheck,
  ]
  for (const source of [
    { kind: 'runtime_refused', errors },
    { kind: 'runtime_failed', errors },
    { kind: 'write_config', candidate_snapshot_id: 'candidate-1' },
    {
      kind: 'recover_after_write_failure',
      candidate_snapshot_id: 'candidate-1',
    },
  ] as const) {
    expect(
      candidateSnapshotId(
        profiles({ kind: 'commit', uid, path: 'p1.yaml', source }),
      ),
    ).toBe('candidate-1')
    expect(
      candidateSnapshotId(config({ kind: 'commit', domain: 'clash', source })),
    ).toBe('candidate-1')
  }
  expect(
    candidateSnapshotId(
      config({
        kind: 'version_conflict',
        domain: 'clash',
        expected: 1,
        actual: 2,
        candidate_snapshot_id: 'candidate-1',
      }),
    ),
  ).toBe('candidate-1')
})

test('errors that kept no candidate have no inspection entry', () => {
  const { candidate_snapshot_id: _id, ...unkept } = keptCheck
  for (const error of [
    undefined,
    new Error('core_rejected_config candidate_snapshot_id=candidate-1'),
    runtime(unkept),
    runtime({ ...keptCheck, candidate_snapshot_id: null }),
    runtime({ kind: 'core_rolled_back', reason: 'candidate-1' }),
    profiles({ kind: 'profile_not_found', uid }),
    config({
      kind: 'commit',
      domain: 'clash',
      source: { kind: 'write_config' },
    }),
    config({
      kind: 'commit',
      domain: 'clash',
      source: {
        kind: 'runtime_refused',
        errors: [{ kind: 'shutting_down' }],
      },
    }),
  ])
    expect(candidateSnapshotId(error)).toBeUndefined()
})

test('only full degradations that kept a candidate name it', () => {
  expect(
    degradationCandidateId({ code: 'runtime_deferred', cause: keptCheck }),
  ).toBe('candidate-1')
  expect(
    degradationCandidateId({
      code: 'runtime_product_publish_failed',
      cause: appliedFailure,
    }),
  ).toBe('candidate-1')
  // A first import whose automatic selection the check refused.
  expect(
    degradationCandidateId({
      code: 'profile_auto_activation_failed',
      profile: uid,
      cause: {
        kind: 'commit',
        source: { kind: 'runtime_refused', errors: [keptCheck] },
      },
    }),
  ).toBe('candidate-1')
  expect(
    degradationCandidateId({
      code: 'materialization_deferred',
      candidate_snapshot_id: 'candidate-1',
    }),
  ).toBe('candidate-1')
  expect(
    degradationCandidateId({ code: 'materialization_deferred' }),
  ).toBeUndefined()
  expect(
    degradationCandidateId({ code: 'proxy_cache_refresh_failed' }),
  ).toBeUndefined()
})
