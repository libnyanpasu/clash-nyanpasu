import type {
  NodeProbeEntry_Serialize,
  NodeProbeKind,
  NodeProbeSnapshot_Serialize,
  RunProxyNodeProbeRequest_Deserialize,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { invokeMutation } from './query-options'

export type ProxyNodeProbeEntry = NodeProbeEntry_Serialize

export type ProxyNodeProbeSnapshot = NodeProbeSnapshot_Serialize

/** Stable map key for indexing probe entries by kind. */
export function proxyNodeProbeKey(probe: NodeProbeKind): string {
  return probe.kind === 'service_connectivity'
    ? `${probe.kind}:${probe.service_id}`
    : probe.kind
}

/** Finds a single probe entry inside a cached snapshot. */
export function findProxyNodeProbe(
  snapshot: ProxyNodeProbeSnapshot | undefined,
  node: string,
  probe: NodeProbeKind,
): ProxyNodeProbeEntry | undefined {
  if (!snapshot) {
    return undefined
  }

  const targetKey = proxyNodeProbeKey(probe)

  return snapshot.entries.find(
    (entry) =>
      entry.node === node && proxyNodeProbeKey(entry.probe) === targetKey,
  )
}

function upsertProbeEntry(
  previous: ProxyNodeProbeSnapshot | undefined,
  entry: ProxyNodeProbeEntry,
): ProxyNodeProbeSnapshot | undefined {
  if (!previous) {
    return previous
  }

  const targetKey = proxyNodeProbeKey(entry.probe)
  const index = previous.entries.findIndex(
    (item) =>
      item.node === entry.node && proxyNodeProbeKey(item.probe) === targetKey,
  )

  const entries =
    index >= 0
      ? previous.entries.map((item, idx) => (idx === index ? entry : item))
      : [...previous.entries, entry]

  return {
    ...previous,
    entries,
  }
}

export type UseProxyNodeInspectionOptions = {
  enabled?: boolean
}

/**
 * Reads runtime metadata and redacted static protocol details for a single
 * proxy node on demand.
 */
export const useProxyNodeInspection = (
  name: string | null,
  options?: UseProxyNodeInspectionOptions,
) => {
  const api = useQueryApi()
  const inspectQuery = api.queries.inspectProxyNode(name ?? '')
  const enabled = (options?.enabled ?? true) && Boolean(name)

  return useQuery({
    ...inspectQuery,
    enabled,
    staleTime: 10_000,
  })
}

export type UseProxyNodeProbesOptions = {
  enabled?: boolean
}

/**
 * Reads cached probe entries for one or more nodes, or all cached nodes when
 * `names` is `null` / omitted.
 */
export const useProxyNodeProbes = (
  names: string[] | null = null,
  options?: UseProxyNodeProbesOptions,
) => {
  const api = useQueryApi()
  const probesQuery = api.queries.getProxyNodeProbes(names)
  const enabled =
    (options?.enabled ?? true) && (names === null || names.length > 0)

  return useQuery({
    ...probesQuery,
    enabled,
  })
}

/**
 * Runs a single diagnostic probe on a proxy node and updates every cached
 * `getProxyNodeProbes` query that includes that node.
 */
export const useRunProxyNodeProbe = () => {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const runMutation = api.mutations.runProxyNodeProbe()

  return useMutation<
    ProxyNodeProbeEntry,
    unknown,
    RunProxyNodeProbeRequest_Deserialize
  >({
    mutationKey: runMutation.mutationKey,
    mutationFn: async (request) =>
      await invokeMutation(runMutation, { request }),
    onSuccess: (entry) => {
      queryClient.setQueriesData<ProxyNodeProbeSnapshot>(
        { queryKey: api.queryKeys.getProxyNodeProbes() },
        (previous) => upsertProbeEntry(previous, entry),
      )
    },
  })
}
