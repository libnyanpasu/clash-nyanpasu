import type { ServiceCommand } from '@nyanpasu/rpc/types'
import { useQuery } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

export const useServicePrompt = (operation: ServiceCommand | null) => {
  const api = useQueryApi()
  const query = useQuery({
    ...api.queries.getServiceInstallPrompt(operation),
    enabled: operation !== null,
  })

  return {
    ...query,
  }
}
