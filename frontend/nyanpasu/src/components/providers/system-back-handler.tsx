import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BackGestureProvider,
  createBackGestureRegistry,
  type BackGestureLayer,
} from '@nyanpasu/ui/back-gesture'
import { isTopLevel } from '@/components/router/mobile-tabs'
import {
  createPageBackGesture,
  PageBackGestureContext,
} from '@/components/router/page-back-gesture'
import {
  createShellWindowAdapter,
  SHELL_BACK_CANCEL_EVENT,
  SHELL_BACK_EVENT,
  SHELL_BACK_PROGRESS_EVENT,
  SHELL_BACK_START_EVENT,
  type ShellBackProgress,
} from '@nyanpasu/platform'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useRouter, type AnyRouter } from '@tanstack/react-router'

const sendEscape = () => {
  const escape = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  return !(document.activeElement ?? document.body).dispatchEvent(escape)
}

function createSystemBack(router: AnyRouter) {
  const { history } = router
  const layers = createBackGestureRegistry()
  const shell = createShellWindowAdapter()

  // What the finger moves, from the start of a gesture to its end.
  let target: BackGestureLayer | 'page' | 'nothing' | null = null

  const canGoBack = () => history.canGoBack() && !isTopLevel(history.location)

  // The system decides who handles a gesture before the page hears of it, and
  // must not lose the page's callback in the middle of one.
  const syncEnabled = () => {
    if (target !== null || page.isPending()) return
    shell?.setBackEnabled(layers.top() !== undefined || canGoBack())
  }

  const page = createPageBackGesture({ router, onSettled: syncEnabled })

  const endGesture = () => {
    const ended = target
    target = null
    return ended
  }

  const goBack = (ended: typeof target) => {
    if (ended === 'page' && page.commit()) return true

    const layer = layers.top()
    const handled = sendEscape()
    if (layer) {
      layer.commit?.(handled)
      return true
    }
    if (handled) return true
    if (!canGoBack()) return false

    history.back()
    return true
  }

  return {
    layers,
    page,
    attach: () => {
      const stops = [
        page.attach(),
        layers.subscribe(syncEnabled),
        history.subscribe(syncEnabled),
      ]
      syncEnabled()
      return () => stops.forEach((stop) => stop())
    },
    start: (gesture: ShellBackProgress, reducedMotion: boolean) => {
      const layer = layers.top()
      if (layer) {
        target = layer
        layer.progress?.(gesture.progress)
      } else if (!reducedMotion && canGoBack() && page.canPreview()) {
        target = 'page'
        page.start(gesture)
      } else {
        target = 'nothing'
      }
    },
    progress: (gesture: ShellBackProgress) => {
      if (target === 'page') page.progress(gesture)
      else if (typeof target === 'object') target?.progress?.(gesture.progress)
    },
    cancel: () => {
      const ended = endGesture()
      if (ended === 'page') page.cancel()
      else if (typeof ended === 'object') ended?.cancel?.()
      syncEnabled()
    },
    /** Whether the page took the gesture; otherwise the system leaves the window. */
    commit: () => {
      const taken = goBack(endGesture())
      syncEnabled()
      return taken
    },
  }
}

function SystemBackProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [back] = useState(() => createSystemBack(router))
  const reducedMotion = useRef(false)
  reducedMotion.current = Boolean(useReducedMotion())

  useEffect(() => back.attach(), [back])

  useEffect(() => {
    const progressOf = (event: Event) =>
      (event as CustomEvent<ShellBackProgress>).detail
    const handlers: [string, (event: Event) => void][] = [
      [
        SHELL_BACK_START_EVENT,
        (event) => back.start(progressOf(event), reducedMotion.current),
      ],
      [SHELL_BACK_PROGRESS_EVENT, (event) => back.progress(progressOf(event))],
      [SHELL_BACK_CANCEL_EVENT, back.cancel],
      [
        SHELL_BACK_EVENT,
        (event) => {
          if (back.commit()) event.preventDefault()
        },
      ],
    ]

    for (const [name, handler] of handlers) {
      window.addEventListener(name, handler)
    }
    return () => {
      for (const [name, handler] of handlers) {
        window.removeEventListener(name, handler)
      }
    }
  }, [back])

  return (
    <BackGestureProvider registry={back.layers}>
      <PageBackGestureContext value={back.page}>
        {children}
      </PageBackGestureContext>
    </BackGestureProvider>
  )
}

/**
 * The mobile system's back gesture closes the topmost dialog, sheet or menu
 * before it leaves the page, and what it would leave follows the finger. With
 * neither to leave, as on the navbar's tabs, the system leaves the window with
 * its own animation.
 */
export default function SystemBackHandler({
  children,
}: {
  children?: ReactNode
}) {
  const isMobileApp = useMatchesPlatform('mobile')

  return isMobileApp ? (
    <SystemBackProvider>{children}</SystemBackProvider>
  ) : (
    children
  )
}
