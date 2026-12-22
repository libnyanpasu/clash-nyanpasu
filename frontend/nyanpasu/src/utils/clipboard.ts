import { commands } from '@/services/rpc'
import { detectRuntime, matchesPlatform } from '@nyanpasu/platform'

/**
 * Copies through a hidden `<textarea>` where `navigator.clipboard` is missing:
 * a LuCI dialog served over plain HTTP is not a secure context.
 */
function copyWithSelection(text: string) {
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  try {
    field.select()
    if (!document.execCommand('copy')) {
      throw new Error('Copying to the clipboard was refused')
    }
  } finally {
    field.remove()
  }
}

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
    if (navigator.clipboard) return navigator.clipboard.writeText(text)
    return copyWithSelection(text)
  }
  if (runtime.bridge !== 'tauri')
    throw new Error('Clipboard is unavailable in this runtime')
  return await commands.writeClipboardText(text)
}
