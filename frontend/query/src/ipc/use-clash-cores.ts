import { RpcFailure } from '@nyanpasu/rpc'
import type {
  CatalogSlot_Serialize,
  CatalogSlotSummary_Serialize,
  ClashCore_Deserialize,
  ClashCore_Serialize,
  CoreSlot_Serialize,
  CoreSlotSummary_Serialize,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { invokeMutation, invokeQuery } from './query-options'

export const ClashCores = {
  mihomo: 'Mihomo',
  'mihomo-alpha': 'Mihomo Alpha',
  'clash-rs': 'ClashRS',
  'clash-rs-alpha': 'ClashRS Alpha',
  meow: 'Meow',
  'meow-alpha': 'Meow Alpha',
} as Record<ClashCore_Serialize, string>

export type ClashCoresInfo = Record<ClashCore_Serialize, ClashCoresDetail>

export type ClashCoresDetail = {
  name: string
  currentVersion: string
  latestVersion?: string
  versionReadError?: boolean
  slot?: CoreSlotSummary_Serialize
  installedTags?: string[]
  ignoredLooseCopy?: boolean
  offer?: CatalogSlotSummary_Serialize
  catalog?: CatalogSlot_Serialize
}

export const CORE_MANAGER_QUERY_KEY = ['coreManager'] as const

async function readIfSupported<T>(read: () => Promise<T>) {
  try {
    return await read()
  } catch (error) {
    if (error instanceof RpcFailure && error.envelope.kind === 'unsupported')
      return
    throw error
  }
}

export const useClashCores = ({ details = true, enabled = true } = {}) => {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const coreQueryKey = api.queries.getCoreVersion('mihomo').queryKey.slice(0, 1)
  const agentSkillsQueryKey = api.queries
    .getCoreAgentSkills('mihomo')
    .queryKey.slice(0, 1)
  const agentSkillsSummaryQueryKey = api.queries
    .getCoreAgentSkillsSummary('mihomo')
    .queryKey.slice(0, 1)
  const refreshCommand = api.mutations.refreshCoreCatalog()
  const variantCommand = api.mutations.setCoreVariant()
  const invalidateManager = () =>
    queryClient.invalidateQueries({ queryKey: CORE_MANAGER_QUERY_KEY })
  const updateCoreCommand = api.mutations.updateCore()
  const changeClashCoreCommand = api.mutations.changeClashCore()
  const restartSidecarCommand = api.mutations.restartSidecar()

  const query = useQuery({
    queryKey: [...CORE_MANAGER_QUERY_KEY, details],
    enabled,
    // Installed programs and the verified cache are available without a network.
    networkMode: 'offlineFirst',
    staleTime: Infinity,
    queryFn: async () => {
      const slots:
        (CoreSlot_Serialize | CoreSlotSummary_Serialize)[] | undefined =
        await readIfSupported(async () =>
          details
            ? await invokeQuery(api.queries.listCoreSlots())
            : await invokeQuery(api.queries.listCoreSlotsSummary()),
        )
      // A bad or missing cache must never hide the installed programs.
      let catalog: (CatalogSlot_Serialize | CatalogSlotSummary_Serialize)[] = []
      if (slots) {
        try {
          const offers = details
            ? await invokeQuery(api.queries.inspectCoreCatalog())
            : await invokeQuery(api.queries.inspectCoreCatalogSummary())
          catalog = offers ?? []
        } catch (error) {
          if (!(
            error instanceof RpcFailure && error.envelope.kind === 'unsupported'
          )) {
            console.error('Failed to read the verified core catalog', error)
          }
        }
      }
      const result = {} as ClashCoresInfo
      for (const core of Object.keys(ClashCores) as ClashCore_Serialize[]) {
        const local = slots?.find(
          (row) => ('summary' in row ? row.summary : row).core === core,
        )
        const remote = catalog.find(
          (row) => ('summary' in row ? row.summary : row).core === core,
        )
        const slot = local && 'summary' in local ? local.summary : local
        const offer = remote && 'summary' in remote ? remote.summary : remote
        result[core] = {
          name: ClashCores[core],
          currentVersion: slot?.version ?? 'N/A',
          versionReadError: slot && slot.source === 'invalid',
          latestVersion: offer?.version ?? undefined,
          slot,
          offer,
          catalog: remote && 'summary' in remote ? remote : undefined,
          installedTags:
            local && 'summary' in local ? local.installed_tags : undefined,
          ignoredLooseCopy:
            local && 'summary' in local ? local.ignored_loose_copy : undefined,
        }
      }
      return result
    },
  })

  const fetchRemote = useMutation({
    mutationKey: refreshCommand.mutationKey,
    mutationFn: () => invokeMutation(refreshCommand),
    onSuccess: invalidateManager,
  })

  const setVariant = useMutation({
    mutationKey: variantCommand.mutationKey,
    mutationFn: (input: { coreType: ClashCore_Serialize; tags: string[] }) =>
      invokeMutation(variantCommand, input),
    onSuccess: invalidateManager,
  })

  const updateCore = useMutation({
    mutationKey: updateCoreCommand.mutationKey,
    mutationFn: (input: {
      coreType: ClashCore_Deserialize
      enrollService: boolean
    }) => invokeMutation(updateCoreCommand, input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: coreQueryKey })
    },
  })

  const upsert = useMutation({
    mutationKey: changeClashCoreCommand.mutationKey,
    mutationFn: async (core: ClashCore_Deserialize) => {
      return await invokeMutation(changeClashCoreCommand, { clashCore: core })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: coreQueryKey })
      invalidateManager()
      queryClient.invalidateQueries({
        queryKey: api.queries.getAppSettings().queryKey,
      })
      queryClient.invalidateQueries({
        queryKey: api.queries.getAppConfig().queryKey,
      })
      queryClient.invalidateQueries({
        queryKey: api.queries.clashApiGetVersion().queryKey,
      })
    },
  })

  const restartSidecar = async () => {
    return await invokeMutation(restartSidecarCommand)
  }

  const inspectUpdater = async (updaterId: number) => {
    return await invokeQuery(api.queries.inspectUpdater(updaterId))
  }

  const inspectUpdaterSummary = async (updaterId: number) => {
    return await invokeQuery(api.queries.inspectUpdaterSummary(updaterId))
  }

  // An update replaces the binary and the agent skills its archive ships after
  // `updateCore` resolves, so its caller refetches once the updater is done.
  const refetchVersions = () =>
    Promise.all([
      invalidateManager(),
      queryClient.invalidateQueries({ queryKey: coreQueryKey }),
      queryClient.invalidateQueries({ queryKey: agentSkillsQueryKey }),
      queryClient.invalidateQueries({ queryKey: agentSkillsSummaryQueryKey }),
    ])

  return {
    query,
    updateCore,
    inspectUpdater,
    inspectUpdaterSummary,
    upsert,
    restartSidecar,
    fetchRemote,
    setVariant,
    refetchVersions,
  }
}

/** The installed version of one core, for views that show only that core. */
export const useClashCoreVersion = (core?: ClashCore_Serialize | null) => {
  const api = useQueryApi()
  const options = api.queries.getCoreVersion(core as ClashCore_Deserialize)
  return useQuery({
    queryKey: options.queryKey,
    queryFn: async () => (await invokeQuery(options)) ?? 'N/A',
    enabled: !!core,
    // Shares the invalidation of `useClashCores`, whose key prefixes this one.
    staleTime: Infinity,
  })
}

/** Restarts or starts the configured core without scanning all installed core versions. */
export const useRestartCore = () => {
  const api = useQueryApi()
  const restartSidecarCommand = api.mutations.restartSidecar()

  return useMutation({
    mutationKey: restartSidecarCommand.mutationKey,
    mutationFn: async () => await invokeMutation(restartSidecarCommand),
  })
}
