import { copyText } from '@nyanpasu/ui/copy-text'
import { commands } from '@/services/rpc'
import { getRuntime, hasDesktopNativeBridge } from '@/services/runtime'

export const readClipboardText = async () => {
  const runtime = getRuntime()
  if (hasDesktopNativeBridge(runtime)) {
    return await commands.readClipboardText()
  }
  if (runtime.platform.surface !== 'unknown') {
    if (!navigator.clipboard) {
      throw new Error('Reading the clipboard needs a secure context')
    }
    return navigator.clipboard.readText()
  }
  throw new Error('Clipboard is unavailable in this runtime')
}

export const writeClipboardText = async (text: string) => {
  const runtime = getRuntime()
  if (hasDesktopNativeBridge(runtime)) {
    return await commands.writeClipboardText(text)
  }
  if (runtime.platform.surface !== 'unknown') {
    return copyText(text)
  }
  throw new Error('Clipboard is unavailable in this runtime')
}
