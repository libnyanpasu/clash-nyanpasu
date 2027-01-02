import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
} from 'react'
import {
  useMatchesAppWindow,
  useWindowSection,
} from '@/components/window/app-window'
import { m } from '@/paraglide/messages'
import { commands, events } from '@/services/rpc'
import { ask, message } from '@/utils/notification'
import {
  DEFAULT_SECTION_OPEN_SETTINGS,
  NAVIGATION_SECTIONS,
  navigationTarget,
  sectionOfPath,
  sectionPath,
} from '@/utils/sections'
import { useWindowLabel } from '@nyanpasu/platform/react'
import { useDetachedSections, useSetting } from '@nyanpasu/query'
import type {
  NavigationSection,
  SectionOpenSettings,
} from '@nyanpasu/rpc/types'
import { useLocation, useRouter } from '@tanstack/react-router'
import { useHasUnsavedDraft } from './unsaved-draft-provider'

/** Sent by the backend to a window that exists, with the path to go to. */
const NAVIGATE_MESSAGE = 'navigate'

type SectionWindows = {
  /** The page this window was opened for, or null in the main window. */
  windowSection: NavigationSection | null
  settings: SectionOpenSettings
  /** Pages in a window of their own, which the navigation bar leaves out. */
  detached: readonly NavigationSection[]
  /** False for the last page of the main window, which has to stay. */
  canDetach: boolean
  openInWindow: (section: NavigationSection) => Promise<void>
  /** Opens a page here although it opens in its own window by default. */
  openHere: (section: NavigationSection) => void
}

const SectionWindowsContext = createContext<SectionWindows | null>(null)

/** Null outside the desktop's main and page windows, where pages do not move. */
export const useSectionWindows = () => useContext(SectionWindowsContext)

const NONE_DETACHED: readonly NavigationSection[] = []

const reportOpenFailure = (error: unknown) =>
  message(m.section_window_open_failed(), { kind: 'error', error })

/**
 * Decides which window each navigation goes to. Every link, menu and history
 * step passes the blocker, so pages do not need to know about windows.
 */
function useNavigationRouting({
  detached,
  settings,
}: Pick<SectionWindows, 'detached' | 'settings'>) {
  const router = useRouter()
  const { history } = router
  const label = useWindowLabel()
  const windowSection = useWindowSection()
  // A page asked for in this window, until the next navigation.
  const inPlace = useRef<NavigationSection | null>(null)

  const redirect = (path: string): boolean => {
    const current = sectionOfPath(router.state.location.pathname)
    const next = sectionOfPath(path)
    const target = navigationTarget({
      next,
      current,
      windowSection,
      detached,
      settings,
      inPlace: inPlace.current,
    })
    inPlace.current = null
    if (next === null || target === 'here') return false

    const opened =
      target === 'section-window'
        ? commands.openSectionWindow(next, path)
        : commands.openSectionInMainWindow(path)
    opened.catch(reportOpenFailure)
    return true
  }

  const redirectRef = useRef(redirect)
  useLayoutEffect(() => {
    redirectRef.current = redirect
  })

  // Registered once, and as a layout effect so that it comes before the
  // blockers that pages add to ask about their drafts: a page is not left when
  // another one opens elsewhere.
  useLayoutEffect(
    () =>
      history.block({
        enableBeforeUnload: false,
        blockerFn: ({ nextLocation }) => redirectRef.current(nextLocation.href),
      }),
    [history],
  )

  useEffect(() => {
    let disposed = false
    const listening = events.windowMessageEvent.listen(({ payload }) => {
      const path: unknown = payload.payload
      if (
        disposed ||
        payload.to !== label ||
        payload.event !== NAVIGATE_MESSAGE ||
        typeof path !== 'string'
      ) {
        return
      }

      inPlace.current = sectionOfPath(path)
      history.push(path)
    })
    listening.catch((error: unknown) =>
      console.error('failed to listen for navigation requests:', error),
    )

    return () => {
      disposed = true
      listening.then((stop) => stop()).catch(() => {})
    }
  }, [history, label])

  return useCallback(
    (section: NavigationSection) => {
      inPlace.current = section
      history.push(sectionPath(section))
    },
    [history],
  )
}

/**
 * Takes the main window off a page that moved to its own window: back to where
 * the user came from, or to the first page that is left. Isolated into a leaf
 * component so `useLocation` changes never re-render `SectionWindowsProvider`.
 */
function LeaveDetachedSectionEffect({
  detached,
}: {
  detached: readonly NavigationSection[]
}) {
  const { history } = useRouter()
  const isMainWindow = useMatchesAppWindow('main')
  const href = useLocation({ select: (location) => location.href })
  const section = sectionOfPath(href)

  const last = useRef(href)
  const previous = useRef<string | null>(null)
  useEffect(() => {
    if (sectionOfPath(last.current) !== section) {
      previous.current = last.current
    }
    last.current = href
  }, [href, section])

  const isDetached =
    isMainWindow && section !== null && detached.includes(section)
  useEffect(() => {
    if (!isDetached) return

    const isAttached = (path: string) => {
      const target = sectionOfPath(path)
      return target !== null && !detached.includes(target)
    }
    const fallback = NAVIGATION_SECTIONS.map(sectionPath).find(isAttached)
    const target =
      previous.current && isAttached(previous.current)
        ? previous.current
        : fallback
    // The user already agreed to leave a draft when the page was moved.
    if (target) history.replace(target, undefined, { ignoreBlocker: true })
  }, [detached, history, isDetached])

  return null
}

/** Mount once per window, inside the router and `UnsavedDraftProvider`. */
export function SectionWindowsProvider({ children }: PropsWithChildren) {
  const enabled = useMatchesAppWindow(['main', 'section'])
  if (!enabled) return children

  return <DesktopSectionWindows>{children}</DesktopSectionWindows>
}

function DesktopSectionWindows({ children }: PropsWithChildren) {
  const { data: detached = NONE_DETACHED } = useDetachedSections()
  const { value: settings = DEFAULT_SECTION_OPEN_SETTINGS } =
    useSetting('section_open')
  const router = useRouter()
  const windowSection = useWindowSection()
  const isMainWindow = useMatchesAppWindow('main')
  const hasUnsavedDraft = useHasUnsavedDraft()

  const openHere = useNavigationRouting({ detached, settings })

  const openInWindow = useCallback(
    async (section: NavigationSection) => {
      const { href } = router.state.location
      const isShown = isMainWindow && sectionOfPath(href) === section

      // The page leaves this window, and its draft does not go with it.
      if (isShown && hasUnsavedDraft()) {
        const confirmed = await ask(m.section_window_unsaved_message(), {
          kind: 'warning',
        })
        if (!confirmed) return
      }

      await commands
        .openSectionWindow(section, isShown ? href : null)
        .catch(reportOpenFailure)
    },
    [router, isMainWindow, hasUnsavedDraft],
  )

  const contextValue = useMemo<SectionWindows>(
    () => ({
      windowSection,
      settings,
      detached,
      canDetach: NAVIGATION_SECTIONS.length - detached.length > 1,
      openInWindow,
      openHere,
    }),
    [windowSection, settings, detached, openInWindow, openHere],
  )

  return (
    <SectionWindowsContext value={contextValue}>
      <LeaveDetachedSectionEffect detached={detached} />
      {children}
    </SectionWindowsContext>
  )
}
