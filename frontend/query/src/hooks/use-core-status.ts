import type { CoreStatusSummary } from '@nyanpasu/rpc/types'
import { useQuery } from '@tanstack/react-query'
import { invokeQuery } from '../ipc/query-options'
import { useQueryApi } from '../provider/rpc-provider'

const projectCoreStatus = (result: CoreStatusSummary | null | undefined) => {
  if (!result) {
    return null
  }

  const status =
    result.state && 'Running' in result.state ? 'Running' : result.state

  return {
    status,
    startAt: result.state_changed_at,
    type: result.host,
    handingOff: result.connectivity.kind === 'handing_off',
    controller:
      status === 'Running' && result.connectivity.kind === 'connected'
        ? (result.controller ?? null)
        : null,
  }
}

/**
 * The core's state for ordinary consumers, read from the safe summary: the
 * controller is its kind, never the socket path or URL, and a stop reason is
 * only a flag. The reason text is not available here.
 */
export function useCoreStatus() {
  const api = useQueryApi()
  const statusOptions = api.queries.getCoreStatusSummary()

  const query = useQuery({
    queryKey: statusOptions.queryKey,
    queryFn: async () => await invokeQuery(statusOptions),
    select: projectCoreStatus,
  })

  return query
}
