import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import { isIpcError, rpcDomainError, RpcFailure } from '@nyanpasu/rpc'
import type {
  ClashReadError,
  CommitAborted,
  ConfigError,
  CoreErrorKind,
  CoreFailure,
  CoreLogReadError,
  DegradationReason,
  EffectFailureCode,
  EffectsError,
  ElevationConsentError,
  ExecutionHost,
  HotkeyAction,
  HotkeyParseError,
  HttpServerControlError,
  InstallCoreBinaryError,
  IpcError,
  LocalSocketControlError,
  OsProxyError,
  PickPortError,
  PortField,
  PortResolveError,
  ProfileContentError,
  ProfileFileError,
  ProfilesError,
  ProfileSyncReadError,
  PublicCommitAborted,
  PublicConfigError,
  PublicDegradationReason,
  PublicFailure,
  PublicHotkeyErrorKind,
  PublicInstallCoreBinaryKind,
  PublicOsProxyError,
  PublicPortResolveKind,
  PublicProfileContentKind,
  PublicProfilesError,
  PublicRemoteAccessErrorKind,
  PublicRuntimeBuildKind,
  PublicRuntimeCheckUnavailableKind,
  PublicRuntimeError,
  PublicRuntimePipelineKind,
  PublicStorageError,
  PublicSubscriptionFetchKind,
  PublicSystemDnsError,
  PublicTransparentProxyValidationKind,
  RemoteAccessError,
  RuntimeBuildError,
  RuntimeError,
  RuntimePipelineError,
  ScriptExecutionError,
  StorageOperationError,
  SystemDnsError,
  TransparentProxyMode,
  TransparentProxyValidationError,
} from '@nyanpasu/rpc/types'
import { coreBlockMessage } from './core-compatibility'
import { stepParts, type ProfileLabel } from './profile-label'
import { describeSyncError } from './sync-error'

/** The candidate a failed runtime operation kept for inspection, if any. */
export function runtimeCandidateId(error: RuntimeError): string | undefined {
  return (
    ('candidate_snapshot_id' in error && error.candidate_snapshot_id) ||
    undefined
  )
}

/** The candidate a degraded change kept, named by its cause. */
export function degradationCandidateId(
  reason: DegradationReason,
): string | undefined {
  switch (reason.code) {
    case 'runtime_deferred':
    case 'runtime_product_publish_failed':
    case 'service_stop_failed':
      return runtimeCandidateId(reason.cause)
    case 'profile_auto_activation_failed':
      return sourceCandidateId(reason.cause)
    case 'materialization_deferred':
      return reason.candidate_snapshot_id || undefined
    default:
      return undefined
  }
}

/** The candidate a profiles or settings owner kept when it refused a change. */
function sourceCandidateId(
  error: ProfilesError | ConfigError,
): string | undefined {
  if (error.kind === 'commit') return commitCandidateId(error.source)
  return (
    ('candidate_snapshot_id' in error && error.candidate_snapshot_id) ||
    undefined
  )
}

function commitCandidateId(source: CommitAborted): string | undefined {
  switch (source.kind) {
    case 'write_config':
    case 'recover_after_write_failure':
      return source.candidate_snapshot_id || undefined
    case 'runtime_refused':
    case 'runtime_failed':
      for (const error of source.errors) {
        const id = runtimeCandidateId(error)
        if (id) return id
      }
      return undefined
  }
}

/**
 * The candidate a failed command kept for inspection in this session: the
 * build a check refused, or the checked one a source then failed to commit.
 * Only full errors carry it; public ones never do.
 */
export function candidateSnapshotId(error: unknown): string | undefined {
  const domain = error instanceof RpcFailure ? rpcDomainError(error) : error
  if (!isIpcError(domain)) return undefined
  const { kind } = domain
  switch (kind.domain) {
    case 'runtime':
      return runtimeCandidateId(kind.error)
    case 'profiles':
    case 'config':
      return sourceCandidateId(kind.error)
    default:
      return undefined
  }
}

/** The simplest message for a failed command, localized by its domain. */
export function ipcErrorMessage(
  error: IpcError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind.domain) {
    case 'unknown':
      return typeof error.detail === 'string'
        ? error.message
        : m.error_public_internal_error()
    case 'profiles':
      return profilesErrorMessage(error.kind.error, profileLabel)
    case 'runtime':
      return runtimeErrorMessage(error.kind.error, profileLabel)
    case 'config':
      return configErrorMessage(error.kind.error, profileLabel)
    case 'storage':
      return storageErrorMessage(error.kind.error)
    case 'http_server':
      return httpServerErrorMessage(error.kind.error)
    case 'local_socket':
      return localSocketErrorMessage(error.kind.error)
    case 'clash_read':
      return clashReadErrorMessage(error.kind.error)
    case 'core_log_read':
      return coreLogReadErrorMessage(error.kind.error)
    case 'sync':
      return describeSyncError(error.kind.error)
    case 'profile_sync_read':
      return profileSyncReadErrorMessage(error.kind.error)
    case 'first_run':
      return m.error_first_run_stale_revision()
    case 'public':
      return publicFailureMessage(error.kind.error)
    case 'system_dns':
      return systemDnsErrorMessage(error.kind.error)
    case 'system_proxy':
      return osProxyErrorMessage(error.kind.error)
    case 'effects':
      return effectsErrorMessage(error.kind.error)
  }
}

/**
 * Why a source's commit did not go through. Shared by every domain that
 * wraps `CommitAborted`.
 */
export function commitAbortedMessage(
  error: CommitAborted,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'write_config':
      return m.error_commit_write_config()
    case 'recover_after_write_failure':
      return m.error_commit_recover_after_write_failure()
    case 'runtime_refused':
      return m.error_commit_runtime_refused({
        reason: runtimeErrorsMessage(error.errors, profileLabel),
      })
    case 'runtime_failed':
      return m.error_commit_runtime_failed({
        reason: runtimeErrorsMessage(error.errors, profileLabel),
      })
  }
}

function runtimeErrorsMessage(
  errors: RuntimeError[],
  profileLabel: ProfileLabel,
) {
  return errors
    .map((error) => runtimeErrorMessage(error, profileLabel))
    .join('\n\n')
}

/** A subscription URL can carry a token, so only its host is shown. */
function hostOf(url: string) {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

export function profilesErrorMessage(
  error: ProfilesError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'profile_not_found':
      return m.error_profiles_profile_not_found()
    case 'profile_has_no_file':
      return m.error_profiles_profile_has_no_file()
    case 'not_a_remote_profile':
      return m.error_profiles_not_a_remote_profile()
    case 'profile_file_not_writable':
      return m.error_profiles_profile_file_not_writable()
    case 'profile_in_use':
      return error.referrers.length > 0
        ? m.error_profiles_profile_in_use_by_profiles({
            count: error.referrers.length,
          })
        : m.error_profiles_profile_in_use_by_selection()
    case 'profile_id_collision':
      return m.error_profiles_profile_id_collision()
    case 'validation_failed':
      return m.error_profiles_validation_failed()
    case 'reorder_list_size_mismatch':
    case 'reorder_list_duplicate':
      return m.error_profiles_reorder_invalid()
    case 'revision_overflow':
      return m.error_profiles_revision_overflow()
    case 'invalid_subscription_url':
      return m.error_profiles_invalid_subscription_url()
    case 'remote_profile_needs_import':
      return m.error_profiles_remote_profile_needs_import()
    case 'refresh_in_progress':
      return m.error_profiles_refresh_in_progress()
    case 'fetch_subscription': {
      const host = hostOf(error.url)
      return error.source.kind === 'subscription_http_status'
        ? m.error_profiles_fetch_subscription_status({
            host,
            status: error.source.status,
          })
        : m.error_profiles_fetch_subscription_failed({ host })
    }
    case 'profile_content_rejected':
      return profileContentMessage(error.source)
    case 'profile_deleted_during_refresh':
      return m.error_profiles_profile_deleted_during_refresh()
    case 'profile_changed_during_refresh':
      return m.error_profiles_profile_changed_during_refresh()
    case 'fingerprint_definition':
      return m.error_profiles_fingerprint_definition()
    case 'read_profile_file':
      return profileFileMessage(
        error.source,
        m.error_profiles_read_profile_file(),
      )
    case 'profile_file_missing':
      return m.error_profiles_profile_file_missing()
    case 'read_external_profile':
      return profileFileMessage(
        error.source,
        m.error_profiles_read_external_profile({ path: error.target }),
      )
    case 'materialization':
      return profileFileMessage(error.source, m.error_profiles_storage_failed())
    case 'version_conflict':
      return m.error_profiles_version_conflict()
    case 'commit':
      return commitAbortedMessage(error.source, profileLabel)
    case 'workflow_not_ready':
      return m.error_profiles_workflow_not_ready()
    case 'profiles_actor_stopped':
    case 'profiles_reply_dropped':
    case 'blocking_task_cancelled':
      return m.error_profiles_service_stopped()
    case 'shutting_down':
      return m.error_profiles_shutting_down()
  }
}

export function configErrorMessage(
  error: ConfigError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'leave_nightly_channel':
      return m.error_config_leave_nightly_channel()
    case 'invalid_update_sources':
      return m.error_config_invalid_update_sources({ reason: error.reason })
    case 'invalid_core_logs':
      return m.error_config_invalid_core_logs({ reason: error.reason })
    case 'invalid_public_ip_probe_sources':
      return m.error_config_invalid_public_ip_probe_sources({
        reason: error.reason,
      })
    case 'invalid_latency_timeout':
      return m.error_config_invalid_latency_timeout({ reason: error.reason })
    case 'invalid_theme_contrast_level':
      return m.error_config_invalid_theme_contrast_level({
        reason: error.reason,
      })
    case 'invalid_remote_access':
      return remoteAccessErrorMessage(error.reason)
    case 'invalid_network_automation':
      return m.error_config_invalid_network_automation({ reason: error.reason })
    case 'validate_hotkey_capability':
      return m.error_config_hotkey_capability_unsupported()
    case 'validate_hotkeys':
      return hotkeyParseMessage(error.source)
    case 'workflow_not_ready':
      return m.error_config_workflow_not_ready()
    case 'shutting_down':
      return m.error_config_shutting_down()
    case 'owner_stopped':
    case 'session_state_stopped':
      return m.error_config_owner_stopped()
    case 'invalid_transparent_proxy':
      return transparentProxyValidationMessage(error.source)
    case 'transparent_proxy_requires_service_mode':
      return m.settings_clash_transparent_proxy_service_mode_required()
    case 'version_conflict':
      return m.error_config_version_conflict()
    case 'commit':
      return commitAbortedMessage(error.source, profileLabel)
    case 'persist_session_state':
      return m.error_config_persist_session_state()
  }
}

function hotkeyParseMessage(error: HotkeyParseError): string {
  switch (error.kind) {
    case 'malformed_entry':
      return m.error_config_hotkey_malformed_entry({ entry: error.entry })
    case 'unknown_function':
      return m.error_config_hotkey_unknown_function({
        function: error.function,
      })
    case 'empty_key_segment':
      return m.error_config_hotkey_empty_key_segment({
        accelerator: error.accelerator,
      })
    case 'unsupported_accelerator':
      return m.error_config_hotkey_unsupported_accelerator({
        accelerator: error.accelerator,
      })
    case 'missing_super_key':
      return m.error_config_hotkey_missing_super_key({
        accelerator: error.accelerator,
      })
    case 'duplicate_accelerator':
      return m.error_config_hotkey_duplicate_accelerator({
        accelerator: error.accelerator,
        first: hotkeyActionName(error.first),
        second: hotkeyActionName(error.second),
      })
  }
}

function hotkeyActionName(action: HotkeyAction): string {
  switch (action) {
    case 'open_or_close_dashboard':
      return m.settings_nyanpasu_hotkey_open_or_close_dashboard()
    case 'clash_mode_rule':
      return m.settings_nyanpasu_hotkey_clash_mode_rule()
    case 'clash_mode_global':
      return m.settings_nyanpasu_hotkey_clash_mode_global()
    case 'clash_mode_direct':
      return m.settings_nyanpasu_hotkey_clash_mode_direct()
    case 'toggle_system_proxy':
      return m.settings_nyanpasu_hotkey_toggle_system_proxy()
    case 'enable_system_proxy':
      return m.settings_nyanpasu_hotkey_enable_system_proxy()
    case 'disable_system_proxy':
      return m.settings_nyanpasu_hotkey_disable_system_proxy()
    case 'toggle_tun_mode':
      return m.settings_nyanpasu_hotkey_toggle_tun_mode()
    case 'enable_tun_mode':
      return m.settings_nyanpasu_hotkey_enable_tun_mode()
    case 'disable_tun_mode':
      return m.settings_nyanpasu_hotkey_disable_tun_mode()
    case 'toggle_transparent_proxy':
      return m.settings_nyanpasu_hotkey_toggle_transparent_proxy()
    case 'enable_transparent_proxy':
      return m.settings_nyanpasu_hotkey_enable_transparent_proxy()
    case 'disable_transparent_proxy':
      return m.settings_nyanpasu_hotkey_disable_transparent_proxy()
  }
}

export function storageErrorMessage(error: StorageOperationError): string {
  switch (error.kind) {
    case 'open_database':
    case 'inspect_database':
    case 'preserve_database':
      return m.error_storage_open()
    case 'begin_transaction':
    case 'open_table':
    case 'read_item':
    case 'write_item':
    case 'remove_item':
    case 'list_items':
    case 'commit_transaction':
      return m.error_storage_access()
    case 'decode_value':
    case 'encode_value':
      return m.error_storage_invalid_value()
  }
}

function effectsErrorMessage(error: EffectsError): string {
  switch (error.kind) {
    case 'effects_stopped':
      return m.error_effects_stopped()
  }
}

function publicFailureMessage(failure: PublicFailure): string {
  switch (failure.domain) {
    case 'profiles':
      return publicProfilesErrorMessage(failure.error)
    case 'runtime':
      return publicRuntimeErrorMessage(failure.error)
    case 'config':
      return publicConfigErrorMessage(failure.error)
    case 'storage':
      return publicStorageErrorMessage(failure.error)
    case 'system_dns':
      return publicSystemDnsErrorMessage(failure.error)
    case 'system_proxy':
      return publicOsProxyErrorMessage(failure.error)
    case 'effects':
      return effectsErrorMessage(failure.error)
    case 'http_server':
      return httpServerErrorMessage(failure.error)
    case 'local_socket':
      return localSocketErrorMessage(failure.error)
    case 'clash_read':
      return clashReadErrorMessage(failure.error)
    case 'core_log_read':
      return coreLogReadErrorMessage(failure.error)
    case 'profile_sync_read':
      return profileSyncReadErrorMessage(failure.error)
    case 'first_run':
      return m.error_first_run_stale_revision()
    case 'core':
      return coreReasonMessage(failure.error.kind)
  }
}

function publicProfilesErrorMessage(error: PublicProfilesError): string {
  switch (error.kind) {
    case 'profile_not_found':
      return m.error_profiles_profile_not_found()
    case 'profile_has_no_file':
      return m.error_profiles_profile_has_no_file()
    case 'not_a_remote_profile':
      return m.error_profiles_not_a_remote_profile()
    case 'profile_file_not_writable':
      return m.error_profiles_profile_file_not_writable()
    case 'profile_in_use':
      return error.referrer_count === 0
        ? m.error_profiles_profile_in_use_by_selection()
        : m.error_profiles_profile_in_use_by_profiles({
            count: error.referrer_count,
          })
    case 'profile_id_collision':
      return m.error_profiles_profile_id_collision()
    case 'validation_failed':
      return m.error_profiles_validation_failed()
    case 'reorder_list_size_mismatch':
    case 'reorder_list_duplicate':
      return m.error_profiles_reorder_invalid()
    case 'revision_overflow':
      return m.error_profiles_revision_overflow()
    case 'invalid_subscription_url':
      return m.error_profiles_invalid_subscription_url()
    case 'remote_profile_needs_import':
      return m.error_profiles_remote_profile_needs_import()
    case 'refresh_in_progress':
      return m.error_profiles_refresh_in_progress()
    case 'fetch_subscription':
      return publicSubscriptionFetchMessage(error.reason)
    case 'profile_content_rejected':
      return publicProfileContentMessage(error.reason)
    case 'profile_deleted_during_refresh':
      return m.error_profiles_profile_deleted_during_refresh()
    case 'profile_changed_during_refresh':
      return m.error_profiles_profile_changed_during_refresh()
    case 'fingerprint_definition':
      return m.error_profiles_fingerprint_definition()
    case 'read_profile_file':
      return error.unsafe_path
        ? m.error_profiles_storage_unsafe_path()
        : m.error_profiles_read_profile_file()
    case 'profile_file_missing':
      return m.error_profiles_profile_file_missing()
    case 'read_external_profile':
      return error.unsafe_path
        ? m.error_profiles_storage_unsafe_path()
        : m.error_public_profiles_read_external_profile()
    case 'materialization':
      return error.unsafe_path
        ? m.error_profiles_storage_unsafe_path()
        : m.error_profiles_storage_failed()
    case 'version_conflict':
      return m.error_profiles_version_conflict()
    case 'commit':
      return publicCommitAbortedMessage(error.source)
    case 'workflow_not_ready':
      return m.error_profiles_workflow_not_ready()
    case 'service_stopped':
      return m.error_profiles_service_stopped()
    case 'shutting_down':
      return m.error_profiles_shutting_down()
  }
}

function publicSubscriptionFetchMessage(
  reason: PublicSubscriptionFetchKind,
): string {
  switch (reason.kind) {
    case 'subscription_http_status':
      return m.error_public_profiles_fetch_subscription_status({
        status: reason.status,
      })
    case 'build_http_client':
    case 'request_subscription':
    case 'read_subscription_body':
      return m.error_public_profiles_fetch_subscription_failed()
  }
}

function publicProfileContentMessage(reason: PublicProfileContentKind): string {
  switch (reason) {
    case 'not_yaml_mapping':
      return m.error_profiles_content_not_yaml()
    case 'missing_proxies':
      return m.error_profiles_content_missing_proxies()
    case 'empty_script':
      return m.error_profiles_content_empty_script()
  }
}

function publicCommitAbortedMessage(commit: PublicCommitAborted): string {
  switch (commit.kind) {
    case 'write_config':
      return m.error_commit_write_config()
    case 'recover_after_write_failure':
      return m.error_commit_recover_after_write_failure()
    case 'runtime_refused':
    case 'runtime_failed': {
      const primary = commit.runtime_causes?.[0]
      const reason = primary
        ? publicRuntimeErrorMessage(primary)
        : m.error_runtime_core_reason_internal()
      return commit.kind === 'runtime_refused'
        ? m.error_commit_runtime_refused({ reason })
        : m.error_commit_runtime_failed({ reason })
    }
  }
}

function publicRuntimeErrorMessage(error: PublicRuntimeError): string {
  switch (error.kind) {
    case 'shutting_down':
      return m.error_runtime_shutting_down()
    case 'owner_unresponsive':
      return m.error_runtime_owner_unresponsive()
    case 'apply_runtime':
      return withCoreReason(m.error_runtime_apply_runtime(), error.core_kind)
    case 'stop_core':
      return withCoreReason(m.error_runtime_stop_core(), error.core_kind)
    case 'recover_runtime':
      return withCoreReason(m.error_runtime_recover_runtime(), error.core_kind)
    case 'recover_service_endpoint':
      return withCoreReason(
        m.error_runtime_recover_service_endpoint(),
        error.core_kind,
      )
    case 'refresh_status':
      return withCoreReason(m.error_runtime_refresh_status(), error.core_kind)
    case 'install_service':
      return serviceOperationMessage(
        m.error_runtime_install_service(),
        error.core_kind,
      )
    case 'start_service':
      return serviceOperationMessage(
        m.error_runtime_start_service(),
        error.core_kind,
      )
    case 'stop_service':
      return serviceOperationMessage(
        m.error_runtime_stop_service(),
        error.core_kind,
      )
    case 'restart_service':
      return serviceOperationMessage(
        m.error_runtime_restart_service(),
        error.core_kind,
      )
    case 'update_service':
      return serviceOperationMessage(
        m.error_runtime_update_service(),
        error.core_kind,
      )
    case 'uninstall_service':
      return serviceOperationMessage(
        m.error_runtime_uninstall_service(),
        error.core_kind,
      )
    case 'move_host':
      return withCoreReason(
        m.error_runtime_move_host({ host: hostName(error.host) }),
        error.core_kind,
      )
    case 'submission_unobserved':
      return withCoreReason(
        m.error_runtime_submission_unobserved(),
        error.core_kind,
      )
    case 'service_hosts_core':
      return m.error_runtime_service_hosts_core()
    case 'configuration_not_in_effect':
      return m.error_runtime_configuration_not_in_effect()
    case 'build_runtime':
      return publicRuntimeBuildMessage(error.source)
    case 'publish_runtime':
      return m.error_public_runtime_publish_runtime()
    case 'resolve_port':
      return publicPortResolveMessage(error.source)
    case 'resolve_core_binary':
      return m.error_runtime_find_core_binary({ core: error.core })
    case 'install_core_binary':
      return installCoreBinaryMessage(error.source)
    case 'prepare_service_install_prompt':
      return m.error_runtime_prepare_service_install_prompt()
    case 'core_rejected_config':
      return withCoreReason(
        m.error_runtime_core_rejected_config(),
        error.core_kind,
      )
    case 'check_unavailable':
      return publicCheckUnavailableMessage(error.reason)
    case 'core_rolled_back':
      return m.error_runtime_core_rolled_back()
    case 'no_runtime_config':
      return m.error_runtime_no_runtime_config()
    case 'serialize_runtime_config':
    case 'convert_runtime_config':
      return m.error_runtime_render_runtime_config()
    case 'runtime_snapshot_changed':
      return m.error_runtime_runtime_snapshot_changed()
    case 'runtime_node_not_found':
      return m.error_runtime_runtime_node_not_found()
  }
}

function publicRuntimeBuildMessage(source: PublicRuntimeBuildKind): string {
  switch (source.kind) {
    case 'start_script_runner':
      return m.error_runtime_build_start_script_runner()
    case 'validate_profiles':
      return m.error_runtime_build_validate_profiles()
    case 'validate_transparent_proxy':
      return publicTransparentProxyMessage(source.reason)
    case 'transparent_proxy_requires_service_mode':
      return m.settings_clash_transparent_proxy_service_mode_required()
    case 'run_pipeline':
      return publicRuntimePipelineMessage(source.stage)
    case 'transforms_failed':
      return m.error_public_runtime_build_transforms_failed()
    case 'unsupported_config_values':
    case 'policy_violation':
      return m.error_public_runtime_build_unsupported_config_value()
    case 'serialize_final_config':
    case 'config_not_mapping':
      return m.error_runtime_build_runtime()
  }
}

function publicRuntimePipelineMessage(
  stage: PublicRuntimePipelineKind,
): string {
  switch (stage) {
    case 'execute_script':
      return m.error_public_runtime_build_script_failed()
    case 'selected_profile_not_found':
      return m.error_public_runtime_build_selected_profile_not_found()
    case 'selected_profile_not_config':
      return m.error_public_runtime_build_selected_profile_not_config()
    case 'composition_member_invalid':
      return m.error_public_runtime_build_composition_member_invalid()
    case 'content_source':
      return m.error_public_runtime_build_content_source()
    case 'parse_profile':
      return m.error_public_runtime_build_parse_profile()
    case 'snapshot':
    case 'internal':
      return m.error_runtime_build_runtime()
  }
}

function publicTransparentProxyMessage(
  reason: PublicTransparentProxyValidationKind,
): string {
  switch (reason.kind) {
    case 'unsupported_target':
      return m.error_transparent_proxy_unsupported_target()
    case 'tun_conflict':
      return m.error_transparent_proxy_tun_conflict()
    case 'missing_listener':
      return m.error_transparent_proxy_missing_listener({ mode: reason.mode })
    case 'zero_port':
      return m.error_transparent_proxy_zero_port()
    case 'empty_target':
      return m.error_transparent_proxy_empty_target()
    case 'invalid_interface':
      return m.error_public_transparent_proxy_invalid_interface()
    case 'duplicate_interface':
      return m.error_transparent_proxy_duplicate_interface()
    case 'too_many_interfaces':
      return m.error_transparent_proxy_too_many_interfaces()
  }
}

function publicPortResolveMessage(source: PublicPortResolveKind): string {
  switch (source.kind) {
    case 'port_not_available':
      return m.error_runtime_port_in_use({ port: source.port })
    case 'no_open_port':
      return m.error_runtime_no_open_port({
        field: portFieldName(source.field),
      })
    case 'port_conflict':
      return m.error_runtime_ports_conflict({
        first: portFieldName(source.first),
        second: portFieldName(source.second),
        port: source.port,
      })
  }
}

function publicCheckUnavailableMessage(
  reason: PublicRuntimeCheckUnavailableKind,
): string {
  switch (reason.kind) {
    case 'backend':
      return withCoreReason(
        m.error_runtime_check_unavailable(),
        reason.core_kind,
      )
  }
}

function publicConfigErrorMessage(error: PublicConfigError): string {
  switch (error.kind) {
    case 'leave_nightly_channel':
      return m.error_config_leave_nightly_channel()
    case 'invalid_update_sources':
      return m.error_public_config_invalid_update_sources()
    case 'invalid_core_logs':
      return m.error_public_config_invalid_core_logs()
    case 'invalid_public_ip_probe_sources':
      return m.error_public_config_invalid_public_ip_probe_sources()
    case 'invalid_latency_timeout':
      return m.error_public_config_invalid_latency_timeout()
    case 'invalid_theme_contrast_level':
      return m.error_public_config_invalid_theme_contrast_level()
    case 'invalid_remote_access':
      return publicRemoteAccessErrorMessage(error.reason)
    case 'invalid_network_automation':
      return m.error_public_config_invalid_network_automation()
    case 'validate_hotkey_capability':
      return m.error_config_hotkey_capability_unsupported()
    case 'validate_hotkeys':
      return publicHotkeyErrorMessage(error.reason)
    case 'workflow_not_ready':
      return m.error_config_workflow_not_ready()
    case 'shutting_down':
      return m.error_config_shutting_down()
    case 'owner_stopped':
      return m.error_config_owner_stopped()
    case 'session_state_stopped':
      return m.error_config_session_state_stopped()
    case 'invalid_transparent_proxy':
      return publicTransparentProxyMessage(error.reason)
    case 'transparent_proxy_requires_service_mode':
      return m.settings_clash_transparent_proxy_service_mode_required()
    case 'version_conflict':
      return m.error_config_version_conflict()
    case 'commit':
      return publicCommitAbortedMessage(error.source)
    case 'persist_session_state':
      return m.error_config_persist_session_state()
  }
}

function publicRemoteAccessErrorMessage(
  reason: PublicRemoteAccessErrorKind,
): string {
  switch (reason) {
    case 'port_zero':
      return m.error_config_remote_access_port_zero()
    case 'anonymous_beyond_operator':
      return m.error_config_remote_access_anonymous_beyond_operator()
    case 'use_dedicated_command':
      return m.error_config_remote_access_use_dedicated_command()
    case 'optional_authentication_beyond_local':
      return m.error_config_remote_access_optional_authentication_beyond_local()
    case 'network_requires_tls':
      return m.error_config_remote_access_network_requires_tls()
    case 'lan_allow_empty':
      return m.error_config_remote_access_lan_allow_empty()
  }
}

function publicHotkeyErrorMessage(reason: PublicHotkeyErrorKind): string {
  switch (reason) {
    case 'malformed_entry':
      return m.error_public_config_hotkey_malformed_entry()
    case 'unknown_function':
      return m.error_public_config_hotkey_unknown_function()
    case 'empty_key_segment':
      return m.error_public_config_hotkey_empty_key_segment()
    case 'unsupported_accelerator':
      return m.error_public_config_hotkey_unsupported_accelerator()
    case 'missing_super_key':
      return m.error_public_config_hotkey_missing_super_key()
    case 'duplicate_accelerator':
      return m.error_public_config_hotkey_duplicate_accelerator()
  }
}

function publicStorageErrorMessage(error: PublicStorageError): string {
  switch (error.kind) {
    case 'open_database':
    case 'inspect_database':
    case 'preserve_database':
      return m.error_storage_open()
    case 'begin_transaction':
    case 'open_table':
    case 'read_item':
    case 'write_item':
    case 'remove_item':
    case 'list_items':
    case 'commit_transaction':
      return m.error_storage_access()
    case 'decode_value':
    case 'encode_value':
      return m.error_storage_invalid_value()
  }
}

function publicSystemDnsErrorMessage(error: PublicSystemDnsError): string {
  switch (error.kind) {
    case 'authorize_dns_flush':
      return m.error_elevation_authorize()
    case 'run_flush_command':
      return m.error_public_system_dns_run_flush_command()
    case 'flush_rejected':
      return error.exit_code !== null && error.exit_code !== undefined
        ? m.error_public_system_dns_flush_rejected_code({
            code: error.exit_code,
          })
        : m.error_public_system_dns_flush_rejected()
    case 'unsupported':
      return m.error_system_dns_unsupported()
  }
}

function publicOsProxyErrorMessage(error: PublicOsProxyError): string {
  switch (error.kind) {
    case 'read_os_proxy':
      return m.error_system_proxy_read_os_proxy()
    case 'write_os_proxy':
      return m.error_public_system_proxy_write_os_proxy()
    case 'unsupported':
      return 'System proxy is not supported on this host'
  }
}

function osProxyErrorMessage(error: OsProxyError): string {
  switch (error.kind) {
    case 'read_os_proxy':
      return m.error_system_proxy_read_os_proxy()
    case 'write_os_proxy':
      return m.error_system_proxy_write_os_proxy({
        host: error.host,
        port: error.port,
      })
    case 'unsupported':
      return 'System proxy is not supported on this host'
  }
}

function remoteAccessErrorMessage(error: RemoteAccessError): string {
  switch (error.kind) {
    case 'port_zero':
      return m.error_config_remote_access_port_zero()
    case 'anonymous_beyond_operator':
      return m.error_config_remote_access_anonymous_beyond_operator_permission({
        permission: `${error.resource}:${error.access}`,
      })
    case 'use_dedicated_command':
      return m.error_config_remote_access_use_dedicated_command()
    case 'optional_authentication_beyond_local':
      return m.error_config_remote_access_optional_authentication_beyond_local()
    case 'network_requires_tls':
      return m.error_config_remote_access_network_requires_tls()
    case 'lan_allow_empty':
      return m.error_config_remote_access_lan_allow_empty()
  }
}

function httpServerErrorMessage(error: HttpServerControlError): string {
  switch (error.kind) {
    case 'read_status_unsupported':
      return m.error_http_server_read_status_unsupported()
    case 'change_unsupported':
      return m.error_http_server_change_unsupported()
    case 'read_status':
      return m.error_http_server_read_status()
  }
}

function localSocketErrorMessage(error: LocalSocketControlError): string {
  switch (error.kind) {
    case 'read_status_unsupported':
      return m.error_local_socket_read_status_unsupported()
    case 'change_unsupported':
      return m.error_local_socket_change_unsupported()
    case 'read_status':
      return m.error_local_socket_read_status()
  }
}

function clashReadErrorMessage(error: ClashReadError): string {
  switch (error.kind) {
    case 'settings_unavailable':
      return m.error_clash_read_settings_unavailable()
    case 'proxies_unavailable':
      return m.error_clash_read_proxies_unavailable()
    case 'unknown_group':
      return m.error_clash_read_unknown_group()
    case 'unknown_proxy':
      return m.error_clash_read_unknown_proxy()
    case 'delay_test_failed':
      return m.error_clash_read_delay_test_failed()
    case 'version_unavailable':
      return m.error_clash_read_version_unavailable()
    case 'rules_unavailable':
      return m.error_clash_read_rules_unavailable()
    case 'rule_providers_unavailable':
      return m.error_clash_read_rule_providers_unavailable()
    case 'proxy_providers_unavailable':
      return m.error_clash_read_proxy_providers_unavailable()
    case 'streams_unavailable':
      return m.error_clash_read_streams_unavailable()
  }
}

function coreLogReadErrorMessage(error: CoreLogReadError): string {
  switch (error.kind) {
    case 'invalid_request':
      return m.error_core_log_read_invalid_request()
    case 'cursor_expired':
      return m.error_core_log_read_cursor_expired()
    case 'record_gone':
      return m.error_core_log_read_record_gone()
    case 'too_large':
      return m.error_core_log_read_too_large()
    case 'unavailable':
      return m.error_core_log_read_unavailable()
  }
}

function profileSyncReadErrorMessage(error: ProfileSyncReadError): string {
  switch (error.kind) {
    case 'unknown_profile':
      return m.error_profile_sync_read_unknown_profile()
    case 'not_remote':
      return m.error_profile_sync_read_not_remote()
    case 'invalid_cursor':
      return m.error_profile_sync_read_invalid_cursor()
    case 'unavailable':
      return m.error_profile_sync_read_unavailable()
  }
}

function elevationConsentErrorMessage(error: ElevationConsentError): string {
  switch (error.kind) {
    case 'authorize_elevation':
      return m.error_elevation_authorize()
  }
}

function systemDnsErrorMessage(error: SystemDnsError): string {
  switch (error.kind) {
    case 'authorize_dns_flush':
      return elevationConsentErrorMessage(error.source)
    case 'run_flush_command':
      return m.error_system_dns_run_flush_command({ command: error.command })
    case 'flush_rejected':
      return m.error_system_dns_flush_rejected({
        command: error.command,
        code: error.code ?? '-',
      })
    case 'unsupported':
      return m.error_system_dns_unsupported()
  }
}

function profileContentMessage(error: ProfileContentError): string {
  switch (error.kind) {
    case 'not_yaml_mapping':
      return m.error_profiles_content_not_yaml()
    case 'missing_proxies':
      return m.error_profiles_content_missing_proxies()
    case 'empty_script':
      return m.error_profiles_content_empty_script()
  }
}

/** Only a path the app refuses is worth telling apart; the rest is the fallback. */
function profileFileMessage(error: ProfileFileError, fallback: string): string {
  switch (error.kind) {
    case 'reserved_path':
    case 'path_escapes_profiles_dir':
    case 'unexpected_node':
    case 'unexpected_symlink':
    case 'existing_file_blocks_symlink':
    case 'symlink_target_not_utf8':
      return m.error_profiles_storage_unsafe_path()
    default:
      return fallback
  }
}

export function runtimeErrorMessage(
  error: RuntimeError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'shutting_down':
      return m.error_runtime_shutting_down()
    case 'owner_unresponsive':
      return m.error_runtime_owner_unresponsive()
    case 'apply_runtime':
      return coreOperationMessage(
        m.error_runtime_apply_runtime(),
        error.failure,
      )
    case 'stop_core':
      return coreOperationMessage(m.error_runtime_stop_core(), error.failure)
    case 'recover_runtime':
      return coreOperationMessage(
        m.error_runtime_recover_runtime(),
        error.failure,
      )
    case 'recover_service_endpoint':
      return coreOperationMessage(
        m.error_runtime_recover_service_endpoint(),
        error.failure,
      )
    case 'refresh_status':
      return coreOperationMessage(
        m.error_runtime_refresh_status(),
        error.failure,
      )
    case 'install_service':
      return serviceOperationMessage(
        m.error_runtime_install_service(),
        error.failure.kind,
      )
    case 'start_service':
      return serviceOperationMessage(
        m.error_runtime_start_service(),
        error.failure.kind,
      )
    case 'stop_service':
      return serviceOperationMessage(
        m.error_runtime_stop_service(),
        error.failure.kind,
      )
    case 'restart_service':
      return serviceOperationMessage(
        m.error_runtime_restart_service(),
        error.failure.kind,
      )
    case 'update_service':
      return serviceOperationMessage(
        m.error_runtime_update_service(),
        error.failure.kind,
      )
    case 'uninstall_service':
      return serviceOperationMessage(
        m.error_runtime_uninstall_service(),
        error.failure.kind,
      )
    case 'move_host':
      return coreOperationMessage(
        m.error_runtime_move_host({ host: hostName(error.host) }),
        error.failure,
      )
    case 'service_hosts_core':
      return m.error_runtime_service_hosts_core()
    case 'configuration_not_in_effect':
      return m.error_runtime_configuration_not_in_effect()
    case 'build_runtime':
      return buildRuntimeMessage(error.source, profileLabel)
    case 'publish_runtime':
      return m.error_runtime_publish_runtime({ path: error.source.path })
    case 'resolve_port':
      return portResolveMessage(error.source)
    case 'resolve_core_binary':
      if (error.source.kind === 'core_block')
        return coreBlockMessage(error.source.reason)
      return m.error_runtime_find_core_binary({ core: error.source.core })
    case 'install_core_binary':
      return installCoreBinaryMessage(error.source)
    case 'prepare_service_install_prompt':
      return m.error_runtime_prepare_service_install_prompt()
    case 'core_rejected_config':
      return withCoreReason(
        m.error_runtime_core_rejected_config(),
        error.core_kind,
      )
    case 'check_unavailable':
      return m.error_runtime_check_unavailable()
    case 'core_rolled_back':
      return m.error_runtime_core_rolled_back()
    case 'submission_unobserved':
      return coreOperationMessage(
        m.error_runtime_submission_unobserved(),
        error.failure,
      )
    case 'no_runtime_config':
      return m.error_runtime_no_runtime_config()
    case 'serialize_runtime_config':
    case 'convert_runtime_config':
      return m.error_runtime_render_runtime_config()
    case 'runtime_snapshot_changed':
      return m.error_runtime_runtime_snapshot_changed()
    case 'runtime_node_not_found':
      return m.error_runtime_runtime_node_not_found()
  }
}

/** What the core operation was, and why the core refused it when it said. */
function coreOperationMessage(action: string, failure: CoreFailure): string {
  return withCoreReason(action, failure.kind)
}

function withCoreReason(
  action: string,
  kind: CoreErrorKind | null | undefined,
): string {
  return kind ? `${action} (${coreReasonMessage(kind)})` : action
}

/**
 * `ServiceActorState::command_error` reports every failed service command as
 * `backend_unavailable`, so omit that generic parenthetical for service
 * operations while preserving specific core reasons.
 */
function serviceOperationMessage(
  action: string,
  kind: CoreErrorKind | null | undefined,
): string {
  return withCoreReason(
    action,
    kind === 'backend_unavailable' ? undefined : kind,
  )
}

function hostName(host: ExecutionHost): string {
  switch (host) {
    case 'local':
      return m.error_runtime_host_local()
    case 'service':
      return m.error_runtime_host_service()
  }
}

function coreReasonMessage(kind: CoreErrorKind): string {
  switch (kind) {
    case 'untrusted_install_directory':
    case 'invalid_signed_manifest':
    case 'unsigned_archive':
      return m.error_runtime_core_service_evidence()
    case 'core_not_ingested':
    case 'ingest_rejected':
      return coreBlockMessage('service_not_ready')
    case 'binary_hash_mismatch':
      return coreBlockMessage('invalid_record')
    case 'busy':
    case 'unsupported_slot':
    case 'unknown_build':
    case 'too_old':
    case 'too_new':
      return coreBlockMessage(kind)
    case 'native_store_unavailable':
      return m.error_runtime_core_reason_native_store_unavailable()
    case 'not_started':
      return m.error_runtime_core_reason_not_started()
    case 'already_running':
      return m.error_runtime_core_reason_already_running()
    case 'revision_conflict':
      return m.error_runtime_core_reason_revision_conflict()
    case 'quarantined':
      return m.error_runtime_core_reason_quarantined()
    case 'config_check_failed':
      return m.error_runtime_core_reason_config_check_failed()
    case 'config_not_found':
      return m.error_runtime_core_reason_config_not_found()
    case 'binary_not_found':
      return m.error_runtime_core_reason_binary_not_found()
    case 'invalid_config':
      return m.error_runtime_core_reason_invalid_config()
    case 'controller_missing':
      return m.error_runtime_core_reason_controller_missing()
    case 'apply_failed':
      return m.error_runtime_core_reason_apply_failed()
    case 'apply_rollback_failed':
      return m.error_runtime_core_reason_apply_rollback_failed()
    case 'stop_unconfirmed':
      return m.error_runtime_core_reason_stop_unconfirmed()
    case 'shutting_down':
      return m.error_runtime_core_reason_shutting_down()
    case 'queue_full':
      return m.error_runtime_core_reason_queue_full()
    case 'operation_conflict':
      return m.error_runtime_core_reason_operation_conflict()
    case 'backend_unavailable':
      return m.error_runtime_core_reason_backend_unavailable()
    case 'internal':
      return m.error_runtime_core_reason_internal()
  }
}

function buildRuntimeMessage(
  error: RuntimeBuildError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'start_script_runner':
      return m.error_runtime_build_start_script_runner()
    case 'validate_profiles':
      return m.error_runtime_build_validate_profiles()
    case 'validate_transparent_proxy':
      return transparentProxyValidationMessage(error.source)
    case 'transparent_proxy_requires_service_mode':
      return m.settings_clash_transparent_proxy_service_mode_required()
    case 'run_pipeline':
      return pipelineMessage(error.source, profileLabel)
    case 'transforms_failed':
      return [
        m.error_runtime_build_transforms_failed({
          names: error.failures
            .map((failure) =>
              failure.kind === 'profile'
                ? profileLabel(failure.id)
                : failure.name,
            )
            .join(', '),
        }),
        ...error.logs.map((log) =>
          [
            stepParts(log.tag)
              .map((part) =>
                typeof part === 'string' ? part : profileLabel(part.profileId),
              )
              .join(''),
            ...log.entries.map((entry) => `[${entry.level}] ${entry.message}`),
          ].join('\n'),
        ),
      ].join('\n\n')
    case 'serialize_final_config':
    case 'config_not_mapping':
      return m.error_runtime_render_runtime_config()
    case 'unsupported_config_values':
      return error.values
        .map((value) =>
          m.error_runtime_build_unsupported_config_value({
            path: value.path,
            value: value.value,
            supported: value.supported.join(', '),
          }),
        )
        .join('\n')
    case 'policy_violation':
      return m.error_public_runtime_build_unsupported_config_value()
  }
}

function pipelineMessage(
  error: RuntimePipelineError,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (error.kind) {
    case 'execute_script':
      return scriptExecutionMessage(error.source)
    case 'selected_profile_not_found':
      return m.error_runtime_build_selected_profile_not_found({
        profile: profileLabel(error.profile),
      })
    case 'selected_profile_not_config':
      return m.error_runtime_build_selected_profile_not_config({
        profile: profileLabel(error.profile),
      })
    case 'composition_member_invalid':
      return m.error_runtime_build_composition_member_invalid({
        composition: profileLabel(error.composition),
      })
    case 'content_source':
      return m.error_runtime_build_content_source({
        profile: profileLabel(error.profile),
      })
    case 'parse_profile':
      return `${m.error_runtime_build_parse_profile({ profile: profileLabel(error.profile) })}\n${error.message}`
    case 'snapshot':
    case 'internal':
      return m.error_runtime_build_runtime()
  }
}

function scriptExecutionMessage(error: ScriptExecutionError): string {
  switch (error.kind) {
    case 'start_engine':
      return m.error_runtime_script_start_engine({
        runtime: error.runtime,
        operation: error.operation,
      })
  }
}

function portMessage(field: PortField, error: PickPortError): string {
  switch (error.kind) {
    case 'port_not_available':
      return m.error_runtime_port_in_use({ port: error.port })
    case 'no_open_port':
      return m.error_runtime_no_open_port({ field: portFieldName(field) })
  }
}

function transparentProxyValidationMessage(
  error: TransparentProxyValidationError,
): string {
  switch (error.kind) {
    case 'unsupported_target':
      return m.error_transparent_proxy_unsupported_target()
    case 'tun_conflict':
      return m.error_transparent_proxy_tun_conflict()
    case 'missing_listener':
      return m.error_transparent_proxy_missing_listener({
        mode: transparentProxyModeName(error.mode),
      })
    case 'zero_port':
      return m.error_transparent_proxy_zero_port()
    case 'empty_target':
      return m.error_transparent_proxy_empty_target()
    case 'invalid_interface':
      return m.error_transparent_proxy_invalid_interface({ name: error.name })
    case 'duplicate_interface':
      return m.error_transparent_proxy_duplicate_interface()
    case 'too_many_interfaces':
      return m.error_transparent_proxy_too_many_interfaces()
  }
}

function transparentProxyModeName(mode: TransparentProxyMode): string {
  switch (mode) {
    case 'disabled':
      return m.settings_clash_transparent_proxy_mode_disabled()
    case 'redir':
      return m.settings_clash_transparent_proxy_mode_redir()
    case 'tproxy':
      return m.settings_clash_transparent_proxy_mode_tproxy()
  }
}

function portResolveMessage(error: PortResolveError): string {
  switch (error.kind) {
    case 'resolve_port':
      return portMessage(error.field, error.source)
    case 'port_conflict':
      return m.error_runtime_ports_conflict({
        first: portFieldName(error.first),
        second: portFieldName(error.second),
        port: error.port,
      })
  }
}

function portFieldName(field: PortField): string {
  switch (field) {
    case 'mixed':
      return m.error_runtime_port_field_mixed()
    case 'http':
      return m.error_runtime_port_field_http()
    case 'socks':
      return m.error_runtime_port_field_socks()
    case 'redir':
      return m.settings_clash_settings_redir_port_label()
    case 'tproxy':
      return m.settings_clash_settings_tproxy_port_label()
    case 'external_controller':
      return m.error_runtime_port_field_external_controller()
  }
}

function installCoreBinaryMessage(
  error: InstallCoreBinaryError | PublicInstallCoreBinaryKind,
): string {
  switch (error.kind) {
    case 'service':
      return error.committed
        ? m.error_runtime_core_service_pending()
        : coreBlockMessage('service_not_ready')
    case 'invalid_record':
      return coreBlockMessage('invalid_record')
    case 'storage':
      return m.error_runtime_install_core_binary_copy({ core: error.core })
    case 'insufficient_space':
      return m.error_runtime_install_core_binary_space({
        core: error.core,
        required: formatBytes(error.required),
        available: formatBytes(error.available),
      })
  }
}

/** Why a committed setting has not taken effect yet, localized by its code. */
export function effectFailureMessage(code: EffectFailureCode): string {
  switch (code) {
    case 'presentation_unsupported':
      return m.effect_failure_presentation_unsupported()
    case 'hotkey_invalid_bindings':
      return m.effect_failure_hotkey_invalid_bindings()
    case 'hotkey_partial_registration':
      return m.effect_failure_hotkey_partial_registration()
    case 'hotkey_shut_down':
      return m.effect_failure_hotkey_shut_down()
    case 'hotkey_stopped':
      return m.effect_failure_hotkey_stopped()
    case 'logger_refresh_failed':
      return m.effect_failure_logger_refresh_failed()
    case 'core_log_storage_failed':
      return m.effect_failure_core_log_storage_failed()
    case 'widget_unavailable':
      return m.effect_failure_widget_unavailable()
    case 'widget_apply_failed':
      return m.effect_failure_widget_apply_failed()
    case 'tray_refresh_failed':
      return m.effect_failure_tray_refresh_failed()
    case 'effect_owner_silent':
      return m.effect_failure_effect_owner_silent()
    case 'proxy_guard_waiting_dependency':
      return m.effect_failure_proxy_guard_waiting_dependency()
    case 'auto_launch_failed':
      return m.effect_failure_auto_launch_failed()
    case 'auto_launch_unsupported':
      return 'Auto-launch is not supported on this host'
    case 'pac_disable_failed':
      return m.effect_failure_pac_disable_failed()
    case 'pac_apply_failed':
      return m.effect_failure_pac_apply_failed()
    case 'pac_unsupported':
      return m.effect_failure_pac_unsupported()
    case 'system_proxy_apply_failed':
      return m.effect_failure_system_proxy_apply_failed()
    case 'system_proxy_unsupported':
      return 'System proxy is not supported on this host'
    case 'system_proxy_port_unresolved':
      return m.effect_failure_system_proxy_port_unresolved()
    case 'system_proxy_restore_failed':
      return m.effect_failure_system_proxy_restore_failed()
    case 'system_proxy_shut_down':
      return m.effect_failure_system_proxy_shut_down()
    case 'system_proxy_stopped':
      return m.effect_failure_system_proxy_stopped()
    case 'transparent_proxy_failed':
      return m.effect_failure_transparent_proxy_failed()
  }
}

type SharedDegradationReason = Exclude<
  DegradationReason,
  | { code: 'runtime_deferred' }
  | { code: 'runtime_product_publish_failed' }
  | { code: 'service_stop_failed' }
  | { code: 'profile_auto_activation_failed' }
>

function sharedDegradationReasonMessage(
  reason: SharedDegradationReason,
): string {
  switch (reason.code) {
    case 'mode_interruption_failed':
    case 'profile_interruption_failed':
    case 'proxy_interruption_failed':
      return m.mutation_degradation_reason_interruption_failed()
    case 'proxy_cache_refresh_failed':
      return m.mutation_degradation_reason_proxy_cache_refresh_failed()
    case 'jobs_journal_unavailable':
      return m.profile_sync_journal_degraded()
    case 'journal_invalid':
      return m.mutation_degradation_reason_journal_invalid()
    case 'materialization_deferred':
      return m.mutation_degradation_reason_materialization_deferred()
    case 'cleanup_deferred':
      return m.mutation_degradation_reason_cleanup_deferred()
    case 'http_server_unavailable':
      return m.mutation_degradation_reason_http_server_unavailable()
    case 'local_socket_unavailable':
      return m.mutation_degradation_reason_local_socket_unavailable()
    default: {
      const _exhaustive: never = reason
      return String(_exhaustive)
    }
  }
}

/** The simplest message for one degradation of a committed mutation. */
export function degradationReasonMessage(
  reason: DegradationReason,
  profileLabel: ProfileLabel = (id) => id,
): string {
  switch (reason.code) {
    case 'runtime_deferred':
      return m.mutation_degradation_reason_runtime_deferred({
        reason: runtimeErrorMessage(reason.cause, profileLabel),
      })
    case 'runtime_product_publish_failed':
    case 'service_stop_failed':
      return runtimeErrorMessage(reason.cause, profileLabel)
    case 'profile_auto_activation_failed':
      return m.mutation_degradation_reason_profile_auto_activation_failed({
        reason: profilesErrorMessage(reason.cause, profileLabel),
      })
    default:
      return sharedDegradationReasonMessage(reason)
  }
}

/** The simplest message for one public degradation without sensitive host detail. */
export function publicDegradationReasonMessage(
  reason: PublicDegradationReason,
): string {
  switch (reason.code) {
    case 'runtime_deferred':
      return m.mutation_degradation_reason_runtime_deferred({
        reason: publicRuntimeErrorMessage(reason.cause),
      })
    case 'runtime_product_publish_failed':
    case 'service_stop_failed':
      return publicRuntimeErrorMessage(reason.cause)
    case 'profile_auto_activation_failed':
      return m.mutation_degradation_reason_profile_auto_activation_failed({
        reason: publicProfilesErrorMessage(reason.cause),
      })
    default:
      return sharedDegradationReasonMessage(reason)
  }
}
