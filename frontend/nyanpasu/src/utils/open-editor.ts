import { rpc } from '@/services/rpc'
import { getRuntime } from '@/services/runtime'
import {
  createBrowserAdapter,
  createShellWindowAdapter,
  type WindowAdapter,
} from '@nyanpasu/platform'
import { getInAppNavigator } from './in-app-navigation'

export type EditorKind = 'profile' | 'css-editor' | 'dns-hosts'

export function editorUrl(kind: EditorKind, uid: string | null): string {
  if (kind === 'dns-hosts' || uid === null) return '/editor/dns-hosts'
  const path = kind === 'css-editor' ? '/editor/css' : '/editor/profile'
  return `${path}?uid=${encodeURIComponent(uid)}`
}

/** Whether the app has a single window, so an editor replaces the page in it. */
function hasSingleWindow() {
  return (
    getRuntime().bridge === 'luci' ||
    import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
  )
}

/** Where leaving an editor goes when the window has no earlier page. */
const EDITOR_FALLBACK_PATH = '/main/profiles'

/**
 * Opens the profile, custom CSS or DNS editor: in a native Tauri window on desktop,
 * in a window with its own recents card in the mobile app, as a page of the LuCI dialog,
 * or in a new browser tab when served over HTTP WebUI.
 */
export async function openEditorWindow(
  kind: EditorKind,
  uid: string | null,
): Promise<void> {
  const shell = createShellWindowAdapter()
  if (shell) {
    shell.open(editorUrl(kind, uid))
    return
  }
  if (hasSingleWindow()) {
    getInAppNavigator()?.push(editorUrl(kind, uid))
    return
  }
  const browser = createBrowserAdapter(getRuntime())
  if (browser) {
    browser.openExternal(editorUrl(kind, uid))
    return
  }
  await rpc.createEditorWindow(kind, uid)
}

/**
 * Closes the editor window on desktop and in the mobile app, or the editor tab in
 * a browser. In the LuCI dialog it returns to the page that opened the editor,
 * never closing the only window.
 */
export async function closeEditorWindow(
  currentWindow: WindowAdapter | null,
): Promise<void> {
  const shell = createShellWindowAdapter()
  if (shell) {
    shell.close()
    return
  }
  if (hasSingleWindow()) {
    getInAppNavigator()?.back(EDITOR_FALLBACK_PATH)
    return
  }
  if (currentWindow) {
    await currentWindow.close()
    return
  }
  if (typeof window !== 'undefined') {
    window.close()
  }
}
