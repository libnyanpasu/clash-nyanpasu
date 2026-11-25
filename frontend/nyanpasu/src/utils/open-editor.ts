import { rpc } from '@/services/rpc'
import { createBrowserAdapter, type WindowAdapter } from '@nyanpasu/platform'

export type EditorKind = 'profile' | 'css-editor'

export function editorUrl(kind: EditorKind, uid: string): string {
  const path = kind === 'css-editor' ? '/editor/css' : '/editor/profile'
  return `${path}?uid=${encodeURIComponent(uid)}`
}

/**
 * Opens the profile or custom CSS editor: in a native Tauri window on desktop,
 * or in a new browser tab when served over HTTP WebUI.
 */
export async function openEditorWindow(
  kind: EditorKind,
  uid: string,
): Promise<void> {
  const browser = createBrowserAdapter()
  if (browser) {
    browser.openExternal(editorUrl(kind, uid))
    return
  }
  await rpc.createEditorWindow(kind, uid)
}

/** Closes the editor window on desktop or the editor tab in a browser. */
export async function closeEditorWindow(
  currentWindow: WindowAdapter | null,
): Promise<void> {
  if (currentWindow) {
    await currentWindow.close()
    return
  }
  if (typeof window !== 'undefined') {
    window.close()
  }
}
