import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * The configuration backups, newest first, and what can be done with them.
 * Creating or deleting one changes the list and the measured storage usage.
 */
export const useConfigBackups = () => {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const listOptions = api.queries.listConfigBackups()
  const usageQueryKey = api.queries.measureStorageUsage().queryKey

  const query = useQuery(listOptions)

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: listOptions.queryKey }),
      queryClient.invalidateQueries({ queryKey: usageQueryKey }),
    ])

  const create = useMutation({
    mutationFn: async () => await api.createConfigBackup(),
    onSuccess: invalidate,
  })

  const remove = useMutation({
    mutationFn: async (name: string) => await api.deleteConfigBackup(name),
    onSuccess: invalidate,
  })

  const open = useMutation({
    mutationFn: async (name: string) => await api.openConfigBackup(name),
  })

  return { query, create, remove, open }
}
