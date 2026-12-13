import { useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * The guard fields the last promoted runtime config forced to the other value
 * than the profiles set. A failed build keeps the previous runtime, so the
 * entries can describe settings the user has since changed. Refetched after
 * every apply.
 */
export const useRuntimeOverriddenFields = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  return useQuery({
    ...api.queries.getRuntimeOverriddenFields(),
    enabled: options?.enabled,
  })
}
