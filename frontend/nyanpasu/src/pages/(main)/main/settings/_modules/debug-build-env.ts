export interface DebugBuildEnv {
  isDev: boolean
  isNightly: boolean
}

export function getDebugBuildEnv(): DebugBuildEnv {
  return {
    isDev: import.meta.env.DEV,
    isNightly: typeof IS_NIGHTLY !== 'undefined' && IS_NIGHTLY,
  }
}
