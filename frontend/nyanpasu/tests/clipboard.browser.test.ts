import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readClipboardText, writeClipboardText } from '@/utils/clipboard'

const mocks = vi.hoisted(() => ({
  runtime: {
    bridge: 'luci',
    platform: { surface: 'browser', clientOs: 'linux' },
  } as {
    bridge: 'tauri' | 'luci' | 'none'
    platform: { surface: 'desktop' | 'browser'; clientOs: string }
  },
  writeClipboardText: vi.fn(),
}))

vi.mock('@/services/rpc', () => ({
  commands: { writeClipboardText: mocks.writeClipboardText },
}))
vi.mock('@nyanpasu/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/platform')>()),
  detectRuntime: () => mocks.runtime,
}))

function setClipboard(value: Partial<Clipboard> | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    value,
    configurable: true,
  })
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  // Drop the instance override to expose the browser's own getter again.
  Reflect.deleteProperty(navigator, 'clipboard')
  vi.restoreAllMocks()
  mocks.runtime = {
    bridge: 'luci',
    platform: { surface: 'browser', clientOs: 'linux' },
  }
})

test('a LuCI dialog without the async clipboard copies through a selection', async () => {
  setClipboard(undefined)
  let copied: { value: string; inDocument: boolean } | undefined
  vi.spyOn(document, 'execCommand').mockImplementation((command) => {
    const field = document.activeElement as HTMLTextAreaElement
    copied = {
      value: field.value,
      inDocument: document.body.contains(field),
    }
    expect(command).toBe('copy')
    return true
  })

  await writeClipboardText('订阅链接 https://example.com/sub')

  expect(copied).toEqual({
    value: '订阅链接 https://example.com/sub',
    inDocument: true,
  })
  expect(document.querySelector('textarea')).toBeNull()
})

test('a refused fallback copy reports the failure and removes its field', async () => {
  setClipboard(undefined)
  vi.spyOn(document, 'execCommand').mockReturnValue(false)

  await expect(writeClipboardText('text')).rejects.toThrow(/refused/)

  expect(document.querySelector('textarea')).toBeNull()
})

test('a secure context uses the async clipboard', async () => {
  const writeText = vi.fn(async () => {})
  setClipboard({ writeText })
  const exec = vi.spyOn(document, 'execCommand')

  await writeClipboardText('text')

  expect(writeText).toHaveBeenCalledWith('text')
  expect(exec).not.toHaveBeenCalled()
})

test('reading needs the async clipboard and says why when it is missing', async () => {
  setClipboard(undefined)

  await expect(readClipboardText()).rejects.toThrow(/secure context/)
})

test('the desktop app copies through the backend', async () => {
  mocks.runtime = {
    bridge: 'tauri',
    platform: { surface: 'desktop', clientOs: 'linux' },
  }

  await writeClipboardText('text')

  expect(mocks.writeClipboardText).toHaveBeenCalledWith('text')
})
