import { readKvStorageLocalCache } from '@nyanpasu/query'

/** KV key of the device-local "use system font" preference. */
export const SYSTEM_FONT_KV_KEY = 'use-system-font'

/** Switch the root font stack; `tokens.css` keys it on `data-font`. */
export const applyDocumentFont = (useSystemFont: boolean) => {
  if (useSystemFont) {
    document.documentElement.dataset.font = 'system'
  } else {
    delete document.documentElement.dataset.font
  }
}

/**
 * The preference as this window last saw it, read from the KV storage's
 * localStorage mirror so the first paint already uses the chosen font.
 */
export const getCachedSystemFont = () =>
  readKvStorageLocalCache(SYSTEM_FONT_KV_KEY) === 'true'
