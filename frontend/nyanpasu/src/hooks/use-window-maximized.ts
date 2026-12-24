import { useCallback, useEffect } from 'react'
import { useMatchesPlatform, useWindowAdapter } from '@nyanpasu/platform/react'
import { useQuery } from '@tanstack/react-query'

const IS_MAXIMIZED_QUERY_KEY = 'isMaximized'

export default function useWindowMaximized() {
  const isMacOS = useMatchesPlatform({ surface: 'desktop', clientOs: 'macos' })
  const appWindow = useWindowAdapter()

  // Only `data` is read, so the tracked query re-renders callers when the
  // state changes, not on every fetch. The first paint does not wait for it:
  // every page's title bar asks, and would blank the window.
  const { data: isMaximized = false, refetch } = useQuery({
    queryKey: [IS_MAXIMIZED_QUERY_KEY],
    queryFn: async () => {
      if (!appWindow) return false
      // why maximized on macOS is fullscreen?
      if (isMacOS) {
        return await appWindow?.isFullscreen()
      }

      return await appWindow?.isMaximized()
    },
    placeholderData: false,
  })

  const handleToggleMaximize = useCallback(async () => {
    await appWindow?.toggleMaximize()
    await refetch()
  }, [appWindow, refetch])

  useEffect(() => {
    // Resizing fires an event every frame; ask over IPC once it settles, and
    // share the request with the other callers of this hook.
    let timer: ReturnType<typeof setTimeout> | undefined

    const onResize = () => {
      clearTimeout(timer)
      timer = setTimeout(() => refetch({ cancelRefetch: false }), 100)
    }

    window.addEventListener('resize', onResize)

    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', onResize)
    }
  }, [refetch])

  return {
    isMaximized,
    toggleMaximize: handleToggleMaximize,
  }
}
