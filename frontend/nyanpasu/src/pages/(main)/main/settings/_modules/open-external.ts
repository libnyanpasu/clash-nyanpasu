import { commands } from '@/services/rpc'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { createBrowserAdapter, detectRuntime } from '@nyanpasu/platform'

/** Opens a link in the system browser rather than in the webview. */
export async function openExternal(url: string) {
  try {
    const browser = createBrowserAdapter()
    if (browser) browser.openExternal(url)
    else if (detectRuntime().bridge === 'tauri') await commands.openThat(url)
  } catch (error) {
    message(formatError(error), { kind: 'error', error })
  }
}
