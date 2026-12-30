import { commands } from '@/services/rpc'
import { getRuntime } from '@/services/runtime'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { createBrowserAdapter } from '@nyanpasu/platform'

/** Opens a link in the system browser rather than in the webview. */
export async function openExternal(url: string) {
  try {
    const runtime = getRuntime()
    const browser = createBrowserAdapter(runtime)
    if (browser) browser.openExternal(url)
    else if (runtime.bridge === 'tauri') await commands.openThat(url)
  } catch (error) {
    message(formatError(error), { kind: 'error', error })
  }
}
