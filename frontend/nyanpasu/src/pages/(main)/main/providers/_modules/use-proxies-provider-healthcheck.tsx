import { useBlockTask } from '@/components/providers/block-task-provider'
import {
  ClashProxiesProviderQueryItem,
  invokeMutation,
  useQueryApi,
} from '@nyanpasu/query'
import { useQueryClient } from '@tanstack/react-query'

export const useProxiesProviderHealthcheck = (
  data: ClashProxiesProviderQueryItem,
) => {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const blockTask = useBlockTask(
    `healthcheck-proxies-provider-${data.name}`,
    async () => {
      await invokeMutation(api.mutations.clashApiHealthcheckProxyProvider(), {
        name: data.name,
      })

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: api.queries.clashApiGetProvidersProxies().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getProxies().queryKey,
        }),
      ])
    },
  )

  return blockTask
}
