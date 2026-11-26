import { rpc } from '@/services/rpc'
import {
  createBrowserAdapter,
  detectRuntime,
  type WindowAdapter,
} from '@nyanpasu/platform'
import { getInAppNavigator } from './in-app-navigation'

export type EditorKind = 'profile' | 'css-editor'

export function editorUrl(kind: EditorKind, uid: string): string {
  const path = kind === 'css-editor' ? '/editor/css' : '/editor/profile'
  return `${path}?uid=${encodeURIComponent(uid)}`
}

/** Where leaving an editor goes when the dialog has no earlier page. */
const EDITOR_FALLBACK_PATH = '/main/profiles'

/**
 * Opens the profile or custom CSS editor: in a native Tauri window on desktop,
 * as a page of the LuCI dialog, or in a new browser tab when served over HTTP WebUI.
 */
export async function openEditorWindow(
  kind: EditorKind,
  uid: string,
): Promise<void> {
  if (detectRuntime().bridge === 'luci') {
    // The dialog is the only window, so the editor replaces the page in it.
    getInAppNavigator()?.push(editorUrl(kind, uid))
    return
  }
  const browser = createBrowserAdapter()
  if (browser) {
    browser.openExternal(editorUrl(kind, uid))
    return
  }
  await rpc.createEditorWindow(kind, uid)
}

/**
 * Closes the editor window on desktop or the editor tab in a browser. In the
 * LuCI dialog it returns to the page that opened the editor, never closing
 * the dialog.
 */
export async function closeEditorWindow(
  currentWindow: WindowAdapter | null,
): Promise<void> {
  if (currentWindow) {
    await currentWindow.close()
    return
  }
  if (detectRuntime().bridge === 'luci') {
    getInAppNavigator()?.back(EDITOR_FALLBACK_PATH)
    return
  }
  if (typeof window !== 'undefined') {
    window.close()
  }
}
