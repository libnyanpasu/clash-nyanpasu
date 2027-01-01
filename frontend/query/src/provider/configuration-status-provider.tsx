import {
  createContext,
  useContext,
  useEffect,
  type PropsWithChildren,
} from 'react'
import type {
  ConfigurationStatusSummary,
  EffectKind,
} from '@nyanpasu/rpc/types'
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { acceptConfigurationStatus } from '../ipc/configuration-status'
import {
  invokeMutation,
  invokeQuery,
  MutationUnconfirmedError,
} from '../ipc/query-options'
import { useQueryApi } from './rpc-provider'

export const CONFIGURATION_STATUS_QUERY_KEY = [
  'getConfigurationStatusSummary',
] as const

type ConfigurationStatusContextValue = {
  status: ConfigurationStatusSummary | undefined
  isLoading: boolean
  isError: boolean
  error: unknown
  refetch: () => Promise<unknown>
  canRetryRuntime: boolean
  canRetryEffect: boolean
  retryRuntime: () => Promise<void>
  retryEffect: (kind: EffectKind) => Promise<void>
  isRetrying: boolean
  retryError: unknown
  isLatestOperationUnconfirmed: boolean
}

const CONFIGURATION_MUTATIONS = new Set<unknown>([
  'patchAppConfig',
  'patchSystemSettings',
  'patchClashConfig',
  'patchClashSystemConfig',
  'patchRuntimeOverrides',
  'patchRuntimeAccess',
  'setProxyMode',
  'changeClashCore',
  'setHotkeys',
  'setServiceMode',
  'createProfile',
  'updateProfile',
  'patchProfileMetadata',
  'patchRemoteProfileOptions',
  'replaceProfileDefinition',
  'takeOverProfile',
  'detachProfile',
  'activateProfile',
  'setProfileValidFields',
  'reorderProfilesByList',
  'deleteProfile',
  'saveProfileFile',
])

const ConfigurationStatusContext =
  createContext<ConfigurationStatusContextValue | null>(null)

/**
 * Shares configuration health polling and events for a mounted dashboard,
 * from the safe summary: diagnostic text is only a flag here.
 */
export function ConfigurationStatusProvider({
  enabled = true,
  canRetryRuntime = true,
  canRetryEffect = true,
  children,
}: PropsWithChildren<{
  enabled?: boolean
  canRetryRuntime?: boolean
  canRetryEffect?: boolean
}>) {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const statusOptions = api.queries.getConfigurationStatusSummary()
  const query = useQuery({
    queryKey: statusOptions.queryKey,
    enabled,
    queryFn: async () =>
      acceptConfigurationStatus(
        queryClient.getQueryData<ConfigurationStatusSummary>(
          CONFIGURATION_STATUS_QUERY_KEY,
        ),
        await invokeQuery(statusOptions),
      ),
    refetchInterval: enabled ? 10_000 : false,
  })

  useEffect(() => {
    if (!enabled) return

    let disposed = false
    let unlisten: (() => void) | undefined
    api.events.configurationStatusSummaryChanged
      .listen((event) =>
        queryClient.setQueryData<ConfigurationStatusSummary>(
          CONFIGURATION_STATUS_QUERY_KEY,
          (previous) => acceptConfigurationStatus(previous, event.payload),
        ),
      )
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
      })
      .catch((error: unknown) => {
        if (!disposed)
          console.error('failed to subscribe to configuration status:', error)
      })
    const stopResync = api.listenResync(() => {
      queryClient
        .invalidateQueries({ queryKey: CONFIGURATION_STATUS_QUERY_KEY })
        .catch((error: unknown) =>
          console.error('failed to resync configuration status:', error),
        )
    })

    return () => {
      disposed = true
      stopResync()
      unlisten?.()
    }
  }, [api, enabled, queryClient])

  const retry = useMutation({
    mutationFn: async (kind: EffectKind | undefined) =>
      await invokeMutation(
        {
          mutationFn: () =>
            kind
              ? api.retryConfigurationEffect(kind)
              : api.retryConfigurationRuntime(),
        },
        undefined,
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: CONFIGURATION_STATUS_QUERY_KEY,
      }),
    onError: async (error) => {
      if (error instanceof MutationUnconfirmedError) await query.refetch()
    },
  })
  const configurationMutations = useMutationState({
    filters: {
      predicate: (mutation) =>
        CONFIGURATION_MUTATIONS.has(mutation.options.mutationKey?.[0]),
    },
    select: (mutation) => mutation.state,
  })
  let latestMutation: (typeof configurationMutations)[number] | undefined
  for (const mutation of configurationMutations) {
    if (!latestMutation || mutation.submittedAt > latestMutation.submittedAt)
      latestMutation = mutation
  }

  const value: ConfigurationStatusContextValue = {
    status: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: async () => {
      const result = await query.refetch()
      if (!result.isError) retry.reset()
      return result
    },
    canRetryRuntime,
    canRetryEffect,
    retryRuntime: async () => {
      if (!canRetryRuntime) return
      await retry.mutateAsync(undefined)
    },
    retryEffect: async (kind) => {
      if (!canRetryEffect) return
      await retry.mutateAsync(kind)
    },
    isRetrying: retry.isPending,
    retryError: retry.error,
    isLatestOperationUnconfirmed:
      latestMutation?.error instanceof MutationUnconfirmedError,
  }

  return (
    <ConfigurationStatusContext.Provider value={value}>
      {children}
    </ConfigurationStatusContext.Provider>
  )
}

export function useConfigurationStatus() {
  const value = useContext(ConfigurationStatusContext)
  if (!value) {
    throw new Error(
      'useConfigurationStatus must be used within a ConfigurationStatusProvider',
    )
  }
  return value
}
