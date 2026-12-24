import { expect, test, vi } from 'vitest'
import { CACHED_LANGUAGE_STORAGE_KEY } from '../src/utils/language'

test('the module the route tree imports leaves the language open', async () => {
  localStorage.removeItem(CACHED_LANGUAGE_STORAGE_KEY)

  await import('../src/pages/(main)/main/profiles/_modules/consts')

  // The first message to run settles the language and caches it, before the
  // entry point could apply the one the shell handed the window.
  expect(localStorage.getItem(CACHED_LANGUAGE_STORAGE_KEY)).toBeNull()
})

test('a storage that refuses access leaves the language changeable', async ({
  onTestFinished,
}) => {
  const { getLocale, setLocale } = await import('../src/paraglide/runtime')
  const refuse = () => {
    throw new DOMException('denied', 'SecurityError')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse)
  onTestFinished(() => {
    vi.restoreAllMocks()
    setLocale('en', { reload: false })
  })

  expect(getLocale()).toBe('en')
  setLocale('ja', { reload: false })
  expect(getLocale()).toBe('ja')
})
