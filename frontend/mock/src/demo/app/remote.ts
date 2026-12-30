import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

/** Remote access, sync and the health the developer page reports: all off. */
export const remoteHandlers: MockHandlers<DemoWorld> = {
  getHttpServerStatus: ({ world }) => ({
    enabled: world.app.config.remote_access.http.enabled,
    url: null,
    port: null,
    tls: null,
    fault: null,
  }),
  getLocalSocketStatus: ({ world }) => ({
    enabled: world.app.config.remote_access.local_socket.enabled,
    endpoint: null,
    fault: null,
  }),
  listLocalNetworks: () => [
    { interface: 'eth0', address: '192.168.1.23', network: '192.168.1.0/24' },
  ],
  getRemoteAccessCertificate: () => null,
  getRemoteAccessAuthorityPem: () => null,
  listRemoteAccessTokens: () => [],
  listRemoteBrowserSessions: () => [],
  createHttpLaunchUrl: () => null,
  exportRemoteAccessAuthority: () => false,

  getSyncStatus: () => ({
    revision: 0,
    availability: 'disabled',
    phase: 'idle',
    progress: null,
    last_success_at: null,
    last_result: null,
    last_error: null,
    open_conflicts: 0,
    blocked_items: [],
    head: null,
    diverged: false,
    last_changes: null,
  }),
  getSyncSettings: () => ({
    settings: {
      enabled: false,
      provider: null,
      device_name: 'Demo device',
      conflict_policy: 'manual',
      interval_minutes: 15,
      sync_on_change: true,
      join_strategy: 'prefer_remote',
      network: 'direct',
    },
    credentials_present: false,
    provider_kinds: ['webdav', 's3', 'fs'],
  }),
  getSyncProviderKinds: () => ['webdav', 's3', 'fs'],
  listSyncConflicts: () => [],
  listSyncSnapshots: () => [],
  listSyncDevices: () => [],

  getConfigurationStatus: ({ world }) => ({
    event_seq: 0,
    maintenance: null,
    source_versions: {
      ...world.app.sourceVersions,
      session: 0,
      profiles: 1,
    },
    runtime: { health: 'healthy', operation_id: null, message: null },
    effects: [],
    sources: [],
    active: null,
    recent_operations: [],
  }),
  getConfigurationStatusSummary: ({ world }) => ({
    event_seq: 0,
    maintenance_active: false,
    source_versions: {
      ...world.app.sourceVersions,
      session: 0,
      profiles: 1,
    },
    runtime: { health: 'healthy', operation_id: null, has_diagnostic: false },
    effects: [],
    sources: [],
    active: null,
    recent_operations: [],
  }),
  retryConfigurationRuntime: () => null,
  retryConfigurationEffect: () => null,
}
