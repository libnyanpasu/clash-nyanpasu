import {
  type ProfileId,
  type ScriptTransformOptionsSnapshot_Serialize,
  type Value,
} from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { invokeMutation } from './query-options'

export type UseScriptTransformOptionsConfig = {
  enabled?: boolean
}

/**
 * Fetches the declarative manifest, saved options, effective options, and
 * schema error (if any) for a script transform profile.
 */
export const useScriptTransformOptions = (
  transformId: ProfileId,
  config?: UseScriptTransformOptionsConfig,
) => {
  const api = useQueryApi()
  const optionsQuery = api.queries.getScriptTransformOptions(transformId)
  const enabled = (config?.enabled ?? true) && Boolean(transformId)

  return useQuery({
    ...optionsQuery,
    enabled,
  })
}

/**
 * Mutations for saving and resetting declarative script transform options.
 * Updates and invalidates both `getScriptTransformOptions` and `getProfiles`.
 */
export const useScriptTransformOptionsMutations = (transformId: ProfileId) => {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const setMutation = api.mutations.setScriptTransformOptions()
  const resetMutation = api.mutations.resetScriptTransformOptions()

  const syncCaches = async (
    snapshot: ScriptTransformOptionsSnapshot_Serialize,
  ) => {
    queryClient.setQueryData(
      api.queryKeys.getScriptTransformOptions(transformId),
      snapshot,
    )
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: api.queryKeys.getScriptTransformOptions(transformId),
      }),
      queryClient.invalidateQueries({
        queryKey: api.queryKeys.getProfiles(),
      }),
      queryClient.invalidateQueries({
        queryKey: api.queryKeys.getProfilesListing(),
      }),
    ])
  }

  const setOptions = useMutation<
    ScriptTransformOptionsSnapshot_Serialize,
    unknown,
    { [key in string]: Value }
  >({
    mutationKey: setMutation.mutationKey,
    mutationFn: async (options) =>
      await invokeMutation(setMutation, {
        transformId,
        options,
      }),
    onSuccess: syncCaches,
  })

  const resetOptions = useMutation<
    ScriptTransformOptionsSnapshot_Serialize,
    unknown,
    void
  >({
    mutationKey: resetMutation.mutationKey,
    mutationFn: async () =>
      await invokeMutation(resetMutation, {
        transformId,
      }),
    onSuccess: syncCaches,
  })

  return {
    setOptions,
    resetOptions,
  }
}

/**
 * Convenience hook combining `useScriptTransformOptions` and its mutations.
 */
export const useScriptOptions = (
  transformId: ProfileId,
  config?: UseScriptTransformOptionsConfig,
) => {
  const query = useScriptTransformOptions(transformId, config)
  const { setOptions, resetOptions } =
    useScriptTransformOptionsMutations(transformId)

  return {
    query,
    setOptions,
    resetOptions,
  }
}
