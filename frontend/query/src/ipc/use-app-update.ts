import { useEffect } from 'react'
import type { AppUpdateSnapshot } from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { CORE_MANAGER_QUERY_KEY } from './use-clash-cores'

export const APP_UPDATE_QUERY_KEY = ['getAppUpdateState'] as const

export function acceptAppUpdateSnapshot<T extends { revision: number }>(
  previous: T | undefined,
  next: T,
) {
  return previous && previous.revision >= next.revision ? previous : next
}

/** Shares the desktop update state and operations; browser surfaces disable updates. */
export function useAppUpdate({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: APP_UPDATE_QUERY_KEY,
    enabled,
    queryFn: async () => {
      const next = await api.getAppUpdateState()
      return acceptAppUpdateSnapshot(
        queryClient.getQueryData<AppUpdateSnapshot>(APP_UPDATE_QUERY_KEY),
        next,
      )
    },
    structuralSharing: (previous, next) =>
      acceptAppUpdateSnapshot(
        previous as AppUpdateSnapshot | undefined,
        next as AppUpdateSnapshot,
      ),
  })

  useEffect(() => {
    if (!enabled) return
    let disposed = false
    let unlisten: (() => void) | undefined
    api.events.appUpdateStateChanged
      .listen(({ payload }) => {
        if (disposed) return
        queryClient.setQueryData<AppUpdateSnapshot>(
          APP_UPDATE_QUERY_KEY,
          (previous) => acceptAppUpdateSnapshot(previous, payload),
        )
      })
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
        if (!disposed)
          return queryClient.invalidateQueries({
            queryKey: APP_UPDATE_QUERY_KEY,
          })
      })
      .catch((error: unknown) => {
        if (!disposed)
          console.error(
            'failed to subscribe to application update state:',
            error,
          )
      })
    const stopResync = api.listenResync(() => {
      queryClient
        .invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY })
        .catch((error: unknown) =>
          console.error('failed to resync application update state:', error),
        )
    })

    return () => {
      disposed = true
      stopResync()
      unlisten?.()
    }
  }, [api, enabled, queryClient])

  const checkedAt = query.data?.last_checked_at
  const blocked = query.data?.core_compatibility
  useEffect(() => {
    if (enabled && checkedAt !== undefined) {
      queryClient.invalidateQueries({ queryKey: CORE_MANAGER_QUERY_KEY })
    }
  }, [enabled, checkedAt, blocked, queryClient])

  const requireEnabled = () => {
    if (!enabled) throw new Error('Application updates require the desktop app')
  }

  const check = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.checkAppUpdate()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY }),
  })
  const download = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.downloadAppUpdate()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY }),
  })
  const cancelDownload = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.cancelAppUpdateDownload()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY }),
  })
  const install = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.installAppUpdate()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY }),
  })
  const discardPackage = useMutation({
    mutationFn: async () => {
      requireEnabled()
      return await api.discardAppUpdatePackage()
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: APP_UPDATE_QUERY_KEY }),
  })

  return {
    query,
    snapshot: query.data,
    isLoading: query.isLoading,
    isPending:
      check.isPending ||
      download.isPending ||
      cancelDownload.isPending ||
      install.isPending ||
      discardPackage.isPending,
    refresh: query.refetch,
    check: check.mutateAsync,
    download: download.mutateAsync,
    cancelDownload: cancelDownload.mutateAsync,
    install: install.mutateAsync,
    discardPackage: discardPackage.mutateAsync,
  }
}
