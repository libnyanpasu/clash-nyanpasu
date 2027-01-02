import { isTauri } from '@tauri-apps/api/core'
import { TauriEvent } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'

export type Surface = 'desktop' | 'mobile' | 'browser' | 'unknown'
export type ClientOs = 'windows' | 'macos' | 'linux' | 'unknown'
export type Bridge = 'tauri' | 'luci' | 'none'
/** The system the backend manages, which the visitor's own device does not tell. */
export type BackendHost = 'generic' | 'openwrt'
export type PlatformInfo = Readonly<{
  surface: Surface
  clientOs: ClientOs
  /** Known once the backend described itself. */
  backendHost?: BackendHost
}>
export type RuntimeInfo = Readonly<{ platform: PlatformInfo; bridge: Bridge }>
export type PlatformKey =
  'desktop' | 'mobile' | 'browser' | Exclude<ClientOs, 'unknown'>
export type PlatformSelector =
  | PlatformKey
  // Matches an OpenWrt backend from LuCI and from a browser on the network.
  | 'openwrt'
  | { surface: Surface; clientOs?: ClientOs }
  | { surface?: Surface; clientOs: ClientOs }
export type PlatformCondition =
  PlatformSelector | readonly [PlatformSelector, ...PlatformSelector[]]

export function matchesPlatform(
  platform: PlatformInfo,
  when: PlatformCondition,
): boolean {
  if (Array.isArray(when)) {
    return when.some((condition) => matchesPlatform(platform, condition))
  }
  if (typeof when === 'string') {
    if (when === 'openwrt') return platform.backendHost === 'openwrt'
    if (when === 'desktop' || when === 'mobile' || when === 'browser')
      return platform.surface === when
    return platform.clientOs === when && platform.surface === 'desktop'
  }
  const selector = when as { surface?: Surface; clientOs?: ClientOs }
  return (
    (selector.surface === undefined || platform.surface === selector.surface) &&
    (selector.clientOs === undefined || platform.clientOs === selector.clientOs)
  )
}

/**
 * Whether a file input may narrow its picker by extension. Android turns
 * `accept` into MIME types and has none for extensions such as `.yaml`, so the
 * picker would offer nothing; validate the chosen file instead.
 */
export const canFilterFileInput = (platform: PlatformInfo) =>
  platform.surface !== 'mobile'

type MatchCases<T> = {
  cases: readonly { when: PlatformCondition; run: () => T }[]
  default?: () => T
}
type MatchMap<T> = Partial<Record<PlatformKey, () => T>> & { default?: () => T }
export function matchPlatform<T>(
  platform: PlatformInfo,
  options: MatchCases<T> | MatchMap<T>,
): T | undefined {
  if ('cases' in options) {
    const found = options.cases.find(({ when }) =>
      matchesPlatform(platform, when),
    )
    return found ? found.run() : options.default?.()
  }
  const osKey =
    platform.surface === 'desktop' && platform.clientOs !== 'unknown'
      ? platform.clientOs
      : undefined
  const selected =
    (osKey && options[osKey]) || options[platform.surface as PlatformKey]
  return selected ? selected() : options.default?.()
}

export function getClientOs(userAgent: string): ClientOs {
  if (/android|iphone|ipad|mobile/i.test(userAgent)) return 'unknown'
  if (/windows/i.test(userAgent)) return 'windows'
  if (/macintosh|mac os x/i.test(userAgent)) return 'macos'
  if (/linux|x11/i.test(userAgent)) return 'linux'
  return 'unknown'
}

/** The LuCI page that hosts the embedded app; a directly opened document returns here. */
export const LUCI_OVERVIEW_PATH =
  '/cgi-bin/luci/admin/services/nyanpasu/overview'

/** Query parameters the LuCI host puts on the embedded document URL. */
export const LUCI_HOST_QUERY = {
  host: 'host',
  hostValue: 'luci',
  nonce: 'nonce',
} as const

function luciHostParams(): URLSearchParams | null {
  try {
    const params = new URLSearchParams(window.location.search)
    return params.get(LUCI_HOST_QUERY.host) === LUCI_HOST_QUERY.hostValue
      ? params
      : null
  } catch {
    return null
  }
}

/** Whether this document is the top-level window, or `null` when that cannot be read. */
function isTopLevelWindow(): boolean | null {
  try {
    return window.parent === window
  } catch {
    // Reading a cross-origin ancestor can throw a `SecurityError`.
    return null
  }
}

/** The app was framed by the LuCI host page, which owns its session and dialog. */
function isEmbeddedInLuci(): boolean {
  return luciHostParams() !== null && isTopLevelWindow() === false
}

/**
 * The LuCI document URL was opened as a top-level page, where no host answers
 * the handshake; the app sends the visitor back to the LuCI overview instead.
 */
export function isStandaloneLuciDirectOpen(): boolean {
  return (
    typeof window !== 'undefined' &&
    luciHostParams() !== null &&
    isTopLevelWindow() === true
  )
}

/** Global the mobile shell's initialization script sets to identify its surface. */
export const SHELL_SURFACE_GLOBAL = '__NYANPASU_SURFACE__'

/**
 * Object the mobile shell's activity adds to the webview, which draws behind
 * the system bars.
 */
export const SHELL_SYSTEM_BARS_GLOBAL = '__NYANPASU_SYSTEM_BARS__'

/** Fired on the window when the areas the system bars cover change. */
export const SHELL_INSETS_EVENT = 'nyanpasu:insets'

/** Object the mobile shell's activity adds to the webview to drive its window. */
export const SHELL_WINDOW_GLOBAL = '__NYANPASU_WINDOW__'

/**
 * Cancelable, fired on the window when the system's back gesture is completed.
 * The shell leaves the window unless the page cancels it.
 */
export const SHELL_BACK_EVENT = 'nyanpasu:back'

/**
 * Fired with `ShellBackProgress` while the finger moves, from Android 14 on. A
 * started gesture ends in either `SHELL_BACK_EVENT` or `SHELL_BACK_CANCEL_EVENT`.
 */
export const SHELL_BACK_START_EVENT = 'nyanpasu:back-start'
export const SHELL_BACK_PROGRESS_EVENT = 'nyanpasu:back-progress'
export const SHELL_BACK_CANCEL_EVENT = 'nyanpasu:back-cancel'

export type ShellBackProgress = Readonly<{
  /** How far the gesture is, from 0 to 1. */
  progress: number
  /** The screen edge the finger started from. */
  edge: 'left' | 'right'
  /** Where the finger is, in CSS pixels from the window's top. */
  touchY: number
  /** The corner radius of the device's screen, in CSS pixels. */
  cornerRadius: number
}>

/** The mobile shell's window: an Android activity with its own webview. */
export interface ShellWindowAdapter {
  /**
   * Whether the page handles the back gesture. While it does not, the system
   * leaves the window and plays its own preview.
   */
  setBackEnabled: (enabled: boolean) => void
  /** The page this window was opened for, or `null` for the main window. */
  path: () => string | null
  /** Shows a page in a window of its own, or returns to the one that has it. */
  open: (path: string) => void
  /**
   * Tells the shell what the page looks like in either mode, so that the next
   * windows open in it. Colors are `#rrggbb`.
   */
  setTheme: (
    mode: 'light' | 'dark' | 'system',
    lightBackground: string,
    darkBackground: string,
  ) => void
  /** Names the window among the recent apps. */
  setTitle: (title: string) => void
  close: () => void
}

export function createShellWindowAdapter(): ShellWindowAdapter | null {
  if (typeof window === 'undefined') return null
  const shell = (window as unknown as Record<string, unknown>)[
    SHELL_WINDOW_GLOBAL
  ] as
    | (Omit<ShellWindowAdapter, 'path'> & { path: () => string | undefined })
    | undefined
  if (!shell) return null

  return {
    setBackEnabled: (enabled) => shell.setBackEnabled(enabled),
    path: () => shell.path() || null,
    open: (path) => shell.open(path),
    setTheme: (mode, lightBackground, darkBackground) =>
      shell.setTheme(mode, lightBackground, darkBackground),
    setTitle: (title) => shell.setTitle(title),
    close: () => shell.close(),
  }
}

export type SafeAreaInsets = Readonly<{
  top: number
  right: number
  bottom: number
  left: number
}>

export interface SystemBarsAdapter {
  /** The CSS pixels the system bars and display cutouts cover at each edge. */
  safeAreaInsets: () => SafeAreaInsets
  /** Keeps the bar icons readable over a dark or light page. */
  setDarkTheme: (dark: boolean) => void
}

export function createSystemBarsAdapter(): SystemBarsAdapter | null {
  if (typeof window === 'undefined') return null
  const bars = (window as unknown as Record<string, unknown>)[
    SHELL_SYSTEM_BARS_GLOBAL
  ] as
    | { safeArea: () => string; setDarkTheme: (dark: boolean) => void }
    | undefined
  if (!bars) return null

  return {
    safeAreaInsets: () => {
      // The shell can only hand over primitives: "top,right,bottom,left".
      const [top, right, bottom, left] = bars.safeArea().split(',').map(Number)
      return { top, right, bottom, left }
    },
    setDarkTheme: (dark) => bars.setDarkTheme(dark),
  }
}

function tauriSurface(): Surface {
  const declared = (window as unknown as Record<string, unknown>)[
    SHELL_SURFACE_GLOBAL
  ]
  return declared === 'mobile' ? 'mobile' : 'desktop'
}

export function detectRuntime(): RuntimeInfo {
  if (typeof window === 'undefined') {
    return {
      platform: { surface: 'unknown', clientOs: 'unknown' },
      bridge: 'none',
    }
  }
  const bridge: Bridge = isTauri()
    ? 'tauri'
    : isEmbeddedInLuci()
      ? 'luci'
      : 'none'
  return {
    platform: {
      surface: bridge === 'tauri' ? tauriSurface() : 'browser',
      clientOs: getClientOs(window.navigator?.userAgent ?? ''),
    },
    bridge,
  }
}

export interface BrowserAdapter {
  alert: (message: string) => void
  confirm: (message: string) => boolean
  navigate: (url: string) => void
  openExternal: (url: string) => void
  download: (url: string) => void
}

/**
 * What the document itself can do. Available on every non-unknown surface
 * except the native desktop Tauri shell, which routes dialogs, links, and
 * downloads through native desktop commands.
 */
export function createBrowserAdapter(
  runtimeOrSurface: RuntimeInfo | Surface = detectRuntime(),
): BrowserAdapter | null {
  if (typeof window === 'undefined') return null
  const runtime: RuntimeInfo =
    typeof runtimeOrSurface === 'string'
      ? {
          platform: { surface: runtimeOrSurface, clientOs: 'unknown' },
          bridge: runtimeOrSurface === 'desktop' ? 'tauri' : 'none',
        }
      : runtimeOrSurface
  if (
    runtime.platform.surface === 'unknown' ||
    (runtime.platform.surface === 'desktop' && runtime.bridge === 'tauri')
  ) {
    return null
  }
  return {
    alert: (message) => window.alert(message),
    confirm: (message) => window.confirm(message),
    navigate: (url) => window.location.assign(url),
    openExternal: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
    download: (url) => {
      const anchor = window.document.createElement('a')
      anchor.href = url
      anchor.click()
    },
  }
}

export type NativeTheme = 'light' | 'dark' | null
export interface WindowAdapter {
  label: () => string
  close: () => Promise<void>
  /**
   * Listens for a close the user asks of the native window. Listening does not
   * decide the close: the shell holds the window back only while guarded.
   */
  onCloseRequested: (listener: () => void) => Promise<() => void>
  show: () => Promise<void>
  minimize: () => Promise<void>
  maximize: () => Promise<void>
  isAlwaysOnTop: () => Promise<boolean>
  setAlwaysOnTop: (value: boolean) => Promise<void>
  isMaximized: () => Promise<boolean>
  isFullscreen: () => Promise<boolean>
  toggleMaximize: () => Promise<void>
  isMinimized: () => Promise<boolean>
  theme: () => Promise<NativeTheme>
  setTheme: (theme: NativeTheme) => Promise<void>
  onThemeChanged: (
    listener: (theme: NativeTheme) => void,
  ) => Promise<() => void>
}

export function createWindowAdapter(
  bridge: Bridge = detectRuntime().bridge,
): WindowAdapter | null {
  if (bridge !== 'tauri') return null
  const appWindow = getCurrentWebviewWindow()
  return {
    label: () => appWindow.label,
    close: () => appWindow.close(),
    // Not Tauri's `onCloseRequested`, which destroys the window after the
    // listener and so takes the decision from the shell.
    onCloseRequested: (listener) =>
      appWindow.listen(TauriEvent.WINDOW_CLOSE_REQUESTED, () => listener()),
    show: () => appWindow.show(),
    minimize: () => appWindow.minimize(),
    maximize: () => appWindow.maximize(),
    isAlwaysOnTop: () => appWindow.isAlwaysOnTop(),
    setAlwaysOnTop: (value) => appWindow.setAlwaysOnTop(value),
    isMaximized: () => appWindow.isMaximized(),
    isFullscreen: () => appWindow.isFullscreen(),
    toggleMaximize: () => appWindow.toggleMaximize(),
    isMinimized: () => appWindow.isMinimized(),
    theme: () => appWindow.theme(),
    setTheme: (theme) => appWindow.setTheme(theme),
    onThemeChanged: async (listener) =>
      appWindow.onThemeChanged((event) => listener(event.payload)),
  }
}

/** The version of the `postMessage` contract between the LuCI host and the app. */
export const LUCI_HOST_PROTOCOL_VERSION = 1

/** Message `type` values of the LuCI host contract, shared with the host script. */
export const LUCI_HOST_MESSAGE_TYPES = {
  /** App to host: asks for the LuCI session. */
  hello: 'nyanpasu:hello',
  /** Host to app: answers `hello` with the session id. */
  init: 'nyanpasu:init',
  /** App to host: React rendered, so the host stops its escape timer. */
  mounted: 'nyanpasu:mounted',
  /** App to host: close the dialog. */
  close: 'nyanpasu:close',
  /** App to host: the session is gone; close the dialog and sign in again. */
  sessionExpired: 'nyanpasu:sessionExpired',
} as const

export type LuciHostMessageType =
  (typeof LUCI_HOST_MESSAGE_TYPES)[keyof typeof LUCI_HOST_MESSAGE_TYPES]

/** How long the host may take to answer `hello` before the handshake fails. */
const LUCI_HANDSHAKE_TIMEOUT_MS = 10_000

export type EmbedHostCapabilities = Readonly<{
  close: boolean
  minimize: boolean
  maximize: boolean
  alwaysOnTop: boolean
}>

/** The page that frames this app; it owns the session and the dialog chrome. */
export interface EmbedHostAdapter {
  readonly capabilities: EmbedHostCapabilities
  /** Resolves the host's LuCI session id; concurrent callers share one handshake. */
  waitForSession: () => Promise<{ sid: string }>
  notifyMounted: () => void
  close: () => void
  notifySessionExpired: () => void
}

/**
 * Talks to the LuCI host through `postMessage` only: no object or function
 * crosses the frame boundary. Every message carries the dialog's `nonce`, and an
 * answer counts only from the same origin, the parent window and that nonce.
 */
export function createEmbedHostAdapter(
  bridge: Bridge = detectRuntime().bridge,
): EmbedHostAdapter | null {
  if (bridge !== 'luci' || typeof window === 'undefined') return null

  const nonce = luciHostParams()?.get(LUCI_HOST_QUERY.nonce) ?? ''
  let session: Promise<{ sid: string }> | null = null

  const post = (type: LuciHostMessageType) => {
    window.parent.postMessage(
      { type, version: LUCI_HOST_PROTOCOL_VERSION, nonce },
      window.location.origin,
    )
  }

  const handshake = () =>
    new Promise<{ sid: string }>((resolve, reject) => {
      if (!nonce) {
        reject(new Error('The LuCI host did not provide a nonce'))
        return
      }

      const finish = () => {
        window.removeEventListener('message', onMessage)
        clearTimeout(timer)
      }
      const onMessage = (event: MessageEvent) => {
        const data: unknown = event.data
        if (
          event.origin !== window.location.origin ||
          event.source !== window.parent ||
          typeof data !== 'object' ||
          data === null
        ) {
          return
        }
        const message = data as Record<string, unknown>
        if (
          message.type !== LUCI_HOST_MESSAGE_TYPES.init ||
          message.version !== LUCI_HOST_PROTOCOL_VERSION ||
          message.nonce !== nonce ||
          typeof message.sid !== 'string' ||
          !message.sid
        ) {
          return
        }
        finish()
        resolve({ sid: message.sid })
      }
      const timer = setTimeout(() => {
        finish()
        reject(new Error('The LuCI host did not answer the handshake'))
      }, LUCI_HANDSHAKE_TIMEOUT_MS)

      window.addEventListener('message', onMessage)
      post(LUCI_HOST_MESSAGE_TYPES.hello)
    })

  return {
    capabilities: {
      close: true,
      minimize: false,
      maximize: false,
      alwaysOnTop: false,
    },
    waitForSession: () => {
      session ??= handshake().catch((error: unknown) => {
        // A later caller may retry a failed handshake.
        session = null
        throw error
      })
      return session
    },
    notifyMounted: () => post(LUCI_HOST_MESSAGE_TYPES.mounted),
    close: () => post(LUCI_HOST_MESSAGE_TYPES.close),
    notifySessionExpired: () => post(LUCI_HOST_MESSAGE_TYPES.sessionExpired),
  }
}

export type WebNotificationOptions = { title: string; body?: string }
export async function showWebNotification({
  title,
  body,
}: WebNotificationOptions): Promise<void> {
  if (typeof window === 'undefined') return
  const fallback = () => window.alert(body ? `${title}: ${body}` : title)
  if (!('Notification' in window)) return fallback()
  try {
    const permission =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission
    if (permission === 'granted') {
      const notification = new Notification(title, { body })
      notification.addEventListener('click', () => window.focus(), {
        once: true,
      })
      return
    }
  } catch {
    // Fall back when browser notifications are unavailable.
  }
  fallback()
}
