import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * The pages that are in a window of their own. Desktop only: other surfaces
 * have no windows, so they pass `enabled: false`.
 */
export function useDetachedSections({
  enabled = true,
}: { enabled?: boolean } = {}) {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const query = useQuery({ ...api.queries.getDetachedSections(), enabled })

  useEffect(() => {
    if (!enabled) return

    let disposed = false
    const { queryKey } = api.queries.getDetachedSections()
    const refetch = async () => {
      if (disposed) return
      // A read in flight may have started before the change.
      await queryClient.cancelQueries({ queryKey })
      await queryClient.invalidateQueries({ queryKey })
    }
    const report = (error: unknown) => {
      if (!disposed) {
        console.error('failed to follow the detached pages:', error)
      }
    }

    const listening = api.events.detachedSectionsChangedEvent.listen(() => {
      refetch().catch(report)
    })
    // A change before the listener was registered went unheard.
    listening.then(refetch).catch(report)

    return () => {
      disposed = true
      listening.then((stop) => stop()).catch(() => {})
    }
  }, [api, enabled, queryClient])

  return query
}
