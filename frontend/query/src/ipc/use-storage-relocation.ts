import type { RelocationRequest, StorageNoticeKind } from '@nyanpasu/rpc/types'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * Where the config and data directories are, how each was chosen, and what past
 * relocations left behind, with the actions on those notices. Retrying the cleanup
 * frees space, so it also refreshes the measured usage.
 */
export const useStorageRelocation = () => {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const relocationOptions = api.queries.getStorageRelocation()
  const usageQueryKey = api.queryKeys.measureStorageUsage()

  const query = useQuery(relocationOptions)

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: relocationOptions.queryKey })

  const schedule = useMutation({
    // The application restarts to carry the request out.
    mutationFn: async (request: RelocationRequest) =>
      await api.scheduleStorageRelocation(request),
  })

  const retryCleanup = useMutation({
    mutationFn: async () => await api.retryStorageCleanup(),
    onSuccess: () =>
      Promise.all([
        invalidate(),
        queryClient.invalidateQueries({ queryKey: usageQueryKey }),
      ]),
  })

  const dismiss = useMutation({
    mutationFn: async (notice: StorageNoticeKind) =>
      await api.dismissStorageNotice(notice),
    onSuccess: invalidate,
  })

  return { query, schedule, retryCleanup, dismiss }
}

/** Stands in while no target is chosen; the check does not run for it. */
const NO_REQUEST: RelocationRequest = { config: null, data: null }

/**
 * Checks a request against the targets as they are now: each target, the space on
 * each volume and the system service. A check is never reused, since the disk can
 * change between two looks; the previous verdict stays shown while the next runs.
 */
export const useStorageRelocationCheck = (
  request: RelocationRequest | null,
) => {
  const api = useQueryApi()

  return useQuery({
    ...api.queries.checkStorageRelocation(request ?? NO_REQUEST),
    enabled: request != null,
    staleTime: 0,
    gcTime: 0,
    placeholderData: keepPreviousData,
  })
}
