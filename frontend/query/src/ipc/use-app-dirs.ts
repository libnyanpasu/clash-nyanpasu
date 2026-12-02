import { useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/** A measurement walks every file, so a visit within a minute reuses it. */
const USAGE_STALE_TIME = 60_000

/**
 * The application's directories, known at once, and how much space they take,
 * measured in the background.
 */
export const useAppDirs = () => {
  const api = useQueryApi()

  const locations = useQuery(api.queries.getStorageLocations())

  const usage = useQuery({
    ...api.queries.measureStorageUsage(),
    staleTime: USAGE_STALE_TIME,
  })

  return { locations, usage }
}
