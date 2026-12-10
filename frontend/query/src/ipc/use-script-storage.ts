import {
  type ProfileId,
  type ScriptStorageScope,
  type ScriptStorageUsage,
  type Value,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { invokeMutation } from './query-options'

export type UseScriptStorageOptions = {
  enabled?: boolean
}

/**
 * Fetches and mutates scoped key-value entries persisted for a transform script.
 */
export const useScriptStorage = (
  transformId: ProfileId,
  scope: ScriptStorageScope | null = null,
  options?: UseScriptStorageOptions,
) => {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const listQuery = api.queries.listScriptStorageItems(transformId, scope)
  const setItemMutation = api.mutations.setScriptStorageItem()
  const deleteItemMutation = api.mutations.deleteScriptStorageItem()
  const clearStorageMutation = api.mutations.clearScriptStorage()

  const enabled = (options?.enabled ?? true) && Boolean(transformId)

  const query = useQuery({
    ...listQuery,
    enabled,
  })

  const invalidateTransformStorage = () =>
    queryClient.invalidateQueries({
      queryKey: api.queryKeys.listScriptStorageItems(transformId),
    })

  const setItem = useMutation<
    ScriptStorageUsage,
    unknown,
    { key: string; value: Value; scope?: ScriptStorageScope | null }
  >({
    mutationKey: setItemMutation.mutationKey,
    mutationFn: async (input) =>
      await invokeMutation(setItemMutation, {
        transformId,
        key: input.key,
        value: input.value,
        scope: input.scope !== undefined ? input.scope : scope,
      }),
    onSuccess: invalidateTransformStorage,
  })

  const deleteItem = useMutation<
    ScriptStorageUsage,
    unknown,
    { key: string; scope?: ScriptStorageScope | null }
  >({
    mutationKey: deleteItemMutation.mutationKey,
    mutationFn: async (input) =>
      await invokeMutation(deleteItemMutation, {
        transformId,
        key: input.key,
        scope: input.scope !== undefined ? input.scope : scope,
      }),
    onSuccess: invalidateTransformStorage,
  })

  const clearStorage = useMutation<
    ScriptStorageUsage,
    unknown,
    { scope?: ScriptStorageScope | null } | void
  >({
    mutationKey: clearStorageMutation.mutationKey,
    mutationFn: async (input) =>
      await invokeMutation(clearStorageMutation, {
        transformId,
        scope: input && input.scope !== undefined ? input.scope : scope,
      }),
    onSuccess: invalidateTransformStorage,
  })

  return {
    query,
    setItem,
    deleteItem,
    clearStorage,
  }
}
