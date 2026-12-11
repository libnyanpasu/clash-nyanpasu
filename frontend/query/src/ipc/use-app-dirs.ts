import { useRuntime } from '@nyanpasu/platform/react'
import type { StorageUsage } from '@nyanpasu/rpc/types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Channel } from '@tauri-apps/api/core'
import { useQueryApi } from '../provider/rpc-provider'

/** A measurement walks every file, so a visit within a minute reuses it. */
const USAGE_STALE_TIME = 60_000

/**
 * The application's directories, known at once, and how much space they take,
 * measured in the background. While a measurement runs, the usage data holds its
 * running totals with `done` unset; the final figures replace them.
 */
export const useAppDirs = () => {
  const api = useQueryApi()
  const runtime = useRuntime()
  const queryClient = useQueryClient()

  const locations = useQuery(api.queries.getStorageLocations())

  const usageKey = api.queryKeys.measureStorageUsage()

  const usage = useQuery({
    queryKey: usageKey,
    queryFn: async () => {
      let settled = false
      // `new Channel()` registers a Tauri callback, so avoid it when no native
      // bridge is present while preserving the `onmessage` slot for fakes.
      const progress =
        runtime.bridge === 'tauri'
          ? new Channel<StorageUsage>()
          : ({ onmessage: () => {} } as unknown as Channel<StorageUsage>)
      progress.onmessage = (running) => {
        // A frame that arrives after the reply must not replace the final figures.
        if (!settled) {
          queryClient.setQueryData<StorageUsage>(usageKey, running)
        }
      }

      try {
        return await api.measureStorageUsage(progress)
      } finally {
        settled = true
      }
    },
    staleTime: USAGE_STALE_TIME,
  })

  return { locations, usage }
}
