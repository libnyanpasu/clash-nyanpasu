import { useRuntime } from '@nyanpasu/platform/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

export function useFirstRunStatus() {
  const api = useQueryApi()
  const { bridge } = useRuntime()
  return useQuery({
    ...api.queries.getFirstRunStatus(),
    networkMode: bridge === 'tauri' ? 'always' : 'online',
  })
}

/** Called only after notice acceptance, while the main window opens. */
export function useFirstRunCore() {
  const api = useQueryApi()
  return useQuery({
    ...api.queries.listCoreSlotsSummary(),
    networkMode: 'always',
    select: (rows) => rows.find((row) => row.selected),
    retry: false,
  })
}

export function useUsageNoticeRequired() {
  const api = useQueryApi()
  const { bridge } = useRuntime()
  return useQuery({
    ...api.queries.getUsageNoticeRequired(),
    networkMode: bridge === 'tauri' ? 'always' : 'online',
    refetchInterval: (query) => (query.state.data === true ? 2000 : false),
    // AuthBootstrapGate clears the cache on principal changes. Navigation to a
    // different host creates a new page client, so each session starts unknown.
    staleTime: (query) => (query.state.data === false ? 'static' : 0),
  })
}

export function useAcceptUsageNotice() {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  return useMutation({
    ...api.mutations.acceptUsageNotice(),
    networkMode: 'always',
    onSuccess: () => {
      // Acceptance is committed even if a refresh has to wait for connectivity.
      queryClient.invalidateQueries({
        queryKey: api.queries.getFirstRunStatus().queryKey,
      })
      queryClient.invalidateQueries({
        queryKey: api.queries.getUsageNoticeRequired().queryKey,
      })
      queryClient.invalidateQueries({
        queryKey: api.queries.getAppConfig().queryKey,
      })
    },
  })
}
