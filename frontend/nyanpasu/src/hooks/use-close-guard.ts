import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { commands } from '@/services/rpc'
import type { WindowAdapter } from '@nyanpasu/platform'
import { useMatchesPlatform, useWindowAdapter } from '@nyanpasu/platform/react'

/**
 * While `guarded`, a close the user asks of the desktop window, such as by the
 * macOS traffic light, Alt+F4 or the taskbar, calls `onCloseRequested` instead
 * of closing it. Elsewhere there is no such window to guard.
 *
 * Returns the window to close through, whose `close` does not ask again.
 */
export function useCloseGuard(
  guarded: boolean,
  onCloseRequested: () => void,
): WindowAdapter | null {
  const adapter = useWindowAdapter()
  const isDesktop = useMatchesPlatform('desktop')
  const appWindow = isDesktop ? adapter : null

  const latest = useRef({ guarded, onCloseRequested })
  useLayoutEffect(() => {
    latest.current = { guarded, onCloseRequested }
  })

  // The shell handles commands concurrently, so they are sent one at a time.
  const sent = useRef(Promise.resolve())
  const setGuard = useCallback((value: boolean) => {
    sent.current = sent.current
      .then(async () => {
        await commands.setWindowCloseGuard(value)
      })
      .catch((error: unknown) =>
        console.error('failed to guard the window:', error),
      )
  }, [])

  useEffect(() => {
    if (!appWindow || !guarded) return

    setGuard(true)
    return () => setGuard(false)
  }, [appWindow, guarded, setGuard])

  useEffect(() => {
    if (!appWindow) return

    const listening = appWindow.onCloseRequested(() => {
      if (!latest.current.guarded) return

      // The shell gave up the guard to hold this request. Setting it again
      // says the page is alive; one that hangs holds a single request.
      setGuard(true)
      latest.current.onCloseRequested()
    })
    listening.catch((error: unknown) =>
      console.error('failed to listen for close requests:', error),
    )

    return () => {
      listening.then((stop) => stop()).catch(() => {})
    }
  }, [appWindow, setGuard])

  if (!appWindow) return adapter

  return {
    ...appWindow,
    close: async () => {
      await commands.closeGuardedWindow()
    },
  }
}
