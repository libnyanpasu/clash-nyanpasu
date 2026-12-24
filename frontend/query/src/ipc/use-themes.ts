import { useRuntime } from '@nyanpasu/platform/react'
import type { ThemeOptions_Deserialize } from '@nyanpasu/rpc/types'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * The theme the backend computes for each of `requests`, in order. Nothing is
 * asked while `requests` is undefined, and the previous themes stay until the
 * next ones arrive.
 */
export const useThemes = (requests: ThemeOptions_Deserialize[] | undefined) => {
  const api = useQueryApi()
  const { bridge } = useRuntime()
  const { data } = useQuery({
    ...api.queries.generateThemes(requests ?? []),
    enabled: requests !== undefined,
    // The desktop backend answers without a network.
    networkMode: bridge === 'tauri' ? 'always' : 'online',
    placeholderData: keepPreviousData,
    // The same settings always give the same theme.
    staleTime: Infinity,
  })

  return data
}
