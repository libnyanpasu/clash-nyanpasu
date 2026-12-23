import { useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

export const useSystemAccentColor = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  const query = useQuery({
    ...api.queries.getSystemAccentColor(),
    // Polled while the window is visible; only these fields are read so a
    // poll that finds nothing new does not re-render the caller. A host that
    // refuses the query is not asked again.
    refetchInterval: (query) => (query.state.status === 'error' ? false : 5000),
    enabled: options?.enabled,
  })

  // `isFetched` stays true once the host has answered or refused.
  return { systemAccentColor: query.data, isFetched: query.isFetched }
}
