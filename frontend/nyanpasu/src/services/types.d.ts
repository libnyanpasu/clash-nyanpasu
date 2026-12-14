/**
 * defines in `vite.config.ts`
 */
declare const IS_NIGHTLY: boolean

interface ImportMetaEnv {
  /** `mock` in the web demo build (`.env.demo`), where an in-page backend answers RPC. */
  readonly VITE_NYANPASU_BACKEND?: 'mock'
}
