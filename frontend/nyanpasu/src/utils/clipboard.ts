import { copyText } from '@nyanpasu/ui/copy-text'
import { commands } from '@/services/rpc'
import { detectRuntime, matchesPlatform } from '@nyanpasu/platform'

export const readClipboardText = async () => {
  const runtime = detectRuntime()
  if (matchesPlatform(runtime.platform, ['browser', 'mobile'])) {
    if (!navigator.clipboard) {
      throw new Error('Reading the clipboard needs a secure context')
    }
    return navigator.clipboard.readText()
  }
  if (runtime.bridge !== 'tauri')
    throw new Error('Clipboard is unavailable in this runtime')
  return await commands.readClipboardText()
}

export const writeClipboardText = async (text: string) => {
  const runtime = detectRuntime()
  if (matchesPlatform(runtime.platform, ['browser', 'mobile'])) {
    return copyText(text)
  }
  if (runtime.bridge !== 'tauri')
    throw new Error('Clipboard is unavailable in this runtime')
  return await commands.writeClipboardText(text)
}
