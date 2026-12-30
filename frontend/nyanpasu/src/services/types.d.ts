/**
 * defines in `vite.config.ts`
 */
declare const IS_NIGHTLY: boolean
declare const DEMO_VERSION_ID: string

interface ImportMetaEnv {
  readonly VITE_NYANPASU_BACKEND?: string
}

declare module '*.svg?react' {
  import type { ComponentProps, FunctionComponent } from 'react'

  const Svg: FunctionComponent<
    ComponentProps<'svg'> & { title?: string; titleId?: string }
  >
  export default Svg
}
