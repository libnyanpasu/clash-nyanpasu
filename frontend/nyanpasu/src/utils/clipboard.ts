import { commands } from '@/services/rpc'
import { getRuntime } from '@/services/runtime'

export const readClipboardText = async () => {
  if (getRuntime().bridge !== 'tauri') return navigator.clipboard.readText()
  return await commands.readClipboardText()
}

export const writeClipboardText = async (text: string) => {
  if (getRuntime().bridge !== 'tauri')
    return navigator.clipboard.writeText(text)
  return await commands.writeClipboardText(text)
}
