import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { invokeMutation } from '../ipc/query-options'
import { useSetting } from '../ipc/use-settings'
import { useQueryApi } from '../provider/rpc-provider'

/** Whether this client is saving service mode, which also moves the core. */
export function useServiceModeSwitching() {
  const { mutationKey } = useQueryApi().mutations.setServiceMode()

  return useIsMutating({ mutationKey }) > 0
}

/** Writes service mode through its dedicated command and waits for saved values. */
export function useServiceMode() {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const setting = useSetting('enable_service_mode')
  const command = api.mutations.setServiceMode()

  const update = useMutation({
    mutationKey: command.mutationKey,
    // Keep the whole outcome so committed_degraded remains a committed result.
    mutationFn: async (enabled: boolean) =>
      await invokeMutation(command, { enabled }),
    // Wait for saved values before allowing the next toggle.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppSettings().queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: api.queries.getAppConfig().queryKey,
        }),
        // The switch ends on the host the core moved to, not the cached one.
        queryClient.invalidateQueries({
          queryKey: api.queries.getCoreStatusSummary().queryKey,
        }),
      ]),
  })

  return {
    value: setting.value,
    mutate: update.mutateAsync,
    isPending: update.isPending,
  }
}
