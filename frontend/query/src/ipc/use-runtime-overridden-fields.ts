import { useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * The guard fields the current runtime config forced to the other value than
 * the profiles set, refetched after every apply.
 */
export const useRuntimeOverriddenFields = () => {
  const api = useQueryApi()
  return useQuery(api.queries.getRuntimeOverriddenFields())
}
