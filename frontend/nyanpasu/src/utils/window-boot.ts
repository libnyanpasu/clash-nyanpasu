import type { WindowBoot } from '@nyanpasu/rpc/types'

declare global {
  interface Window {
    __NYANPASU_BOOT__?: WindowBoot
  }
}

const TAKEN_KEY = 'window-boot-taken'

/**
 * What the desktop shell put in this window as it built it. Only the first load
 * takes it: a reload runs the same script again, and by then the caches hold
 * newer values. Each item stands in until its query answers.
 */
export const takeWindowBoot = (): WindowBoot | undefined => {
  const boot = window.__NYANPASU_BOOT__

  if (!boot || sessionStorage.getItem(TAKEN_KEY)) {
    return undefined
  }

  sessionStorage.setItem(TAKEN_KEY, '1')

  return boot
}

export const windowBoot = takeWindowBoot()
