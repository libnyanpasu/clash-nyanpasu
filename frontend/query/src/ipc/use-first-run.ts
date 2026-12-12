import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

export function useFirstRunStatus() {
  const api = useQueryApi()
  return useQuery(api.queries.getFirstRunStatus())
}

export function useUsageNoticeRequired() {
  const api = useQueryApi()
  return useQuery(api.queries.getUsageNoticeRequired())
}

export function useAcceptUsageNotice() {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  return useMutation({
    ...api.mutations.acceptUsageNotice(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: api.queries.getFirstRunStatus().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getUsageNoticeRequired().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppConfig().queryKey,
        }),
      ])
    },
  })
}
