import {
  createContext,
  createElement,
  Fragment,
  useContext,
  useMemo,
  type ReactNode,
} from 'react'
import {
  createWindowAdapter,
  detectRuntime,
  matchesPlatform,
  type Bridge,
  type PlatformCondition,
  type PlatformInfo,
  type RuntimeInfo,
  type WindowAdapter,
} from './index'

const PlatformContext = createContext<RuntimeInfo | null>(null)
const WindowContext = createContext<WindowAdapter | null | undefined>(undefined)

export function PlatformProvider({
  platform,
  bridge = 'none',
  window,
  children,
}: {
  platform: PlatformInfo
  bridge?: Bridge
  window?: WindowAdapter | null
  children: ReactNode
}) {
  const runtime = useMemo(() => ({ platform, bridge }), [platform, bridge])
  const resolvedWindow = useMemo(
    () => (window === undefined ? createWindowAdapter(bridge) : window),
    [bridge, window],
  )

  return createElement(
    PlatformContext.Provider,
    { value: runtime },
    createElement(WindowContext.Provider, { value: resolvedWindow }, children),
  )
}

export function useRuntime(): RuntimeInfo {
  const runtime = useContext(PlatformContext)
  const detected = useMemo(detectRuntime, [])
  // The application installs a stable snapshot above the router. The runtime
  // fallback also keeps standalone components and test harnesses usable.
  return runtime ?? detected
}

export function usePlatform(): PlatformInfo {
  return useRuntime().platform
}

export function useWindowAdapter(): WindowAdapter | null {
  const providedWindow = useContext(WindowContext)
  const runtime = useRuntime()
  const fallbackWindow = useMemo(
    () =>
      providedWindow === undefined
        ? createWindowAdapter(runtime.bridge)
        : providedWindow,
    [providedWindow, runtime.bridge],
  )
  return fallbackWindow
}

export function useWindowLabel(): string | null {
  const window = useWindowAdapter()
  return window ? window.label() : null
}

export function useMatchesPlatform(when: PlatformCondition): boolean {
  return matchesPlatform(usePlatform(), when)
}

type PlatformProps = { fallback?: ReactNode; children?: ReactNode } & (
  | { when: PlatformCondition; unless?: never }
  | { unless: PlatformCondition; when?: never }
)

/**
 * Renders `children` on the platforms `when` names, or on all but the ones `unless` names. It
 * says whether a feature exists there; whether this caller may use it is a capability question.
 */
export function Platform({
  when,
  unless,
  fallback = null,
  children,
}: PlatformProps) {
  const platform = usePlatform()
  const shown =
    when !== undefined
      ? matchesPlatform(platform, when)
      : !matchesPlatform(platform, unless)
  return shown ? createElement(Fragment, null, children) : fallback
}

type PlatformShortcutProps = { fallback?: ReactNode; children?: ReactNode }

export function PlatformDesktop(props: PlatformShortcutProps) {
  return <Platform when="desktop" {...props} />
}
export function PlatformBrowser(props: PlatformShortcutProps) {
  return <Platform when="browser" {...props} />
}
export function PlatformWindows(props: PlatformShortcutProps) {
  return <Platform when="windows" {...props} />
}
export function PlatformMacos(props: PlatformShortcutProps) {
  return <Platform when="macos" {...props} />
}
export function PlatformLinux(props: PlatformShortcutProps) {
  return <Platform when="linux" {...props} />
}
