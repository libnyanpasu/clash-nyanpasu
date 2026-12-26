import type {
  BootConstants_Serialize,
  BootState_Serialize,
  WindowBoot_Serialize,
} from '@nyanpasu/rpc/types'

declare global {
  interface Window {
    __NYANPASU_BOOT__?: WindowBoot_Serialize
  }
}

const TAKEN_KEY = 'window-boot-taken'

const takeState = (): BootState_Serialize | undefined => {
  const state = window.__NYANPASU_BOOT__?.state

  if (!state) {
    return undefined
  }

  try {
    if (sessionStorage.getItem(TAKEN_KEY)) {
      return undefined
    }

    sessionStorage.setItem(TAKEN_KEY, '1')

    return state
  } catch {
    // Without the mark, this load cannot be told from a reload.
    return undefined
  }
}

/**
 * What the desktop shell put in this window as it built it. A reload runs the
 * same script again: the constants still hold, but the state is only for the
 * first load, as the caches have newer values by then.
 */
export const takeWindowBoot = (): {
  constants?: BootConstants_Serialize
  state?: BootState_Serialize
} => ({
  constants: window.__NYANPASU_BOOT__?.constants,
  state: takeState(),
})

export const windowBoot = takeWindowBoot()
