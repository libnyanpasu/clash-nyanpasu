import { useEffect } from 'react'
import type {
  JoinStrategy,
  ProviderConfig,
  ReplicaRole,
  SyncConflict,
  SyncDevice,
  SyncNetwork,
  SyncResolution,
  SyncSecrets,
  SyncSettings,
  SyncSettingsView,
  SyncStatus,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

export const SYNC_STATUS_QUERY_KEY = ['getSyncStatus'] as const
export const SYNC_SETTINGS_QUERY_KEY = ['getSyncSettings'] as const
export const SYNC_CONFLICTS_QUERY_KEY = ['listSyncConflicts'] as const
export const SYNC_SNAPSHOTS_QUERY_KEY = ['listSyncSnapshots'] as const
export const SYNC_DEVICES_QUERY_KEY = ['listSyncDevices'] as const

/** Resolve foreign ownership without loading the entire sync settings surface. */
export function useSyncDeviceName(machineId: string) {
  const api = useQueryApi()
  return useQuery({
    queryKey: SYNC_DEVICES_QUERY_KEY,
    queryFn: async () => await api.listSyncDevices(),
    select: (devices) =>
      devices.find((device) => device.machine_id === machineId)?.name,
    retry: false,
    staleTime: 60_000,
  }).data
}

/** Keeps the newer of two statuses; a delayed read never replaces a newer one. */
export function acceptSyncStatus(
  previous: SyncStatus | undefined,
  next: SyncStatus,
) {
  return previous && previous.revision >= next.revision ? previous : next
}

/**
 * The desktop sync surface: status, settings, conflicts, snapshots and the
 * devices sharing the vault, which are read only while sync is on.
 * Every operation is a desktop-only command, so a browser surface disables it.
 */
export function useSync({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const status = useQuery({
    queryKey: SYNC_STATUS_QUERY_KEY,
    enabled,
    queryFn: async () => {
      const next = await api.getSyncStatus()
      return acceptSyncStatus(
        queryClient.getQueryData<SyncStatus>(SYNC_STATUS_QUERY_KEY),
        next,
      )
    },
    structuralSharing: (previous, next) =>
      acceptSyncStatus(previous as SyncStatus | undefined, next as SyncStatus),
  })

  const settings = useQuery({
    queryKey: SYNC_SETTINGS_QUERY_KEY,
    enabled,
    queryFn: async () => await api.getSyncSettings(),
  })

  const conflicts = useQuery({
    queryKey: SYNC_CONFLICTS_QUERY_KEY,
    enabled,
    queryFn: async () => await api.listSyncConflicts(),
  })

  const snapshots = useQuery({
    queryKey: SYNC_SNAPSHOTS_QUERY_KEY,
    enabled,
    queryFn: async () => await api.listSyncSnapshots(),
  })

  const devices = useQuery({
    queryKey: SYNC_DEVICES_QUERY_KEY,
    enabled: enabled && settings.data?.settings.enabled === true,
    queryFn: async () => await api.listSyncDevices(),
  })

  useEffect(() => {
    if (!enabled) return
    let disposed = false
    let unlisten: (() => void) | undefined
    const refresh = () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: SYNC_CONFLICTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: SYNC_SNAPSHOTS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: SYNC_DEVICES_QUERY_KEY }),
      ]).catch((error: unknown) =>
        console.error('failed to refresh sync state:', error),
      )
    api.events.syncStatusChangedEvent
      .listen(({ payload }) => {
        if (disposed) return
        queryClient.setQueryData<SyncStatus>(
          SYNC_STATUS_QUERY_KEY,
          (previous) => acceptSyncStatus(previous, payload),
        )
        refresh().catch(() => undefined)
      })
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
        if (!disposed)
          return queryClient.invalidateQueries({
            queryKey: SYNC_STATUS_QUERY_KEY,
          })
      })
      .catch((error: unknown) => {
        if (!disposed)
          console.error('failed to subscribe to sync status:', error)
      })
    const stopResync = api.listenResync(() => {
      queryClient
        .invalidateQueries({ queryKey: SYNC_STATUS_QUERY_KEY })
        .catch((error: unknown) =>
          console.error('failed to resync sync status:', error),
        )
    })
    return () => {
      disposed = true
      stopResync()
      unlisten?.()
    }
  }, [api, enabled, queryClient])

  const requireEnabled = () => {
    if (!enabled) throw new Error('Configuration sync requires the desktop app')
  }
  const refreshAll = () =>
    Promise.all(
      [
        SYNC_STATUS_QUERY_KEY,
        SYNC_SETTINGS_QUERY_KEY,
        SYNC_CONFLICTS_QUERY_KEY,
        SYNC_SNAPSHOTS_QUERY_KEY,
        SYNC_DEVICES_QUERY_KEY,
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )

  const saveReplica = useMutation({
    mutationFn: async (input: {
      id: string | null
      provider: ProviderConfig
      role: ReplicaRole
      network: SyncNetwork
      secrets: SyncSecrets | null
    }) => {
      requireEnabled()
      return await api.saveSyncReplica(
        input.id,
        input.provider,
        input.role,
        input.network,
        input.secrets,
      )
    },
    onSettled: refreshAll,
  })

  const replicaAction = useMutation({
    mutationFn: async ({
      action,
      id,
    }: {
      action: 'test' | 'mirror' | 'promote' | 'remove'
      id: string
    }) => {
      requireEnabled()
      switch (action) {
        case 'test':
          return await api.testSyncReplica(id)
        case 'mirror':
          return await api.mirrorSyncReplica(id)
        case 'promote':
          return await api.promoteSyncReplica(id)
        case 'remove':
          return await api.removeSyncReplica(id)
      }
    },
    onSettled: refreshAll,
  })

  const configure = useMutation({
    mutationFn: async (input: {
      settings: SyncSettings
      secrets: SyncSecrets | null
    }) => {
      requireEnabled()
      return await api.configureSync(input.settings, input.secrets)
    },
    onSettled: refreshAll,
  })

  const testConnection = useMutation({
    mutationFn: async (input: {
      settings: SyncSettings
      secrets: SyncSecrets | null
    }) => {
      requireEnabled()
      return await api.testSyncConnection(input.settings, input.secrets)
    },
  })

  const enable = useMutation({
    mutationFn: async (strategy: JoinStrategy) => {
      requireEnabled()
      return await api.enableSync(strategy)
    },
    onSettled: refreshAll,
  })

  const disable = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.disableSync()
    },
    onSettled: refreshAll,
  })

  const syncNow = useMutation({
    mutationFn: async (
      approval: {
        confirmRevision: number
        strategy: JoinStrategy | null
      } | null,
    ) => {
      requireEnabled()
      return await api.syncNow(
        approval?.confirmRevision ?? null,
        approval?.strategy ?? null,
      )
    },
    onSettled: refreshAll,
  })

  const resolveConflicts = useMutation({
    mutationFn: async (resolutions: SyncResolution[]) => {
      requireEnabled()
      return await api.resolveSyncConflicts(resolutions)
    },
    onSettled: refreshAll,
  })

  const restoreSnapshot = useMutation({
    mutationFn: async (snapshotId: string) => {
      requireEnabled()
      return await api.restoreSyncSnapshot(snapshotId)
    },
    onSettled: refreshAll,
  })

  return {
    status,
    settings,
    conflicts,
    snapshots,
    devices,
    saveReplica,
    replicaAction,
    configure,
    testConnection,
    enable,
    disable,
    syncNow,
    resolveConflicts,
    restoreSnapshot,
  }
}

export type { SyncConflict, SyncDevice, SyncSettings, SyncSettingsView }
