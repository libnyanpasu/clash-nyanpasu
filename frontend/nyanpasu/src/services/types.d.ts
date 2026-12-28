/**
 * defines in `vite.config.ts`
 */
declare const IS_NIGHTLY: boolean

declare module '*.svg?react' {
  import type { ComponentProps, FunctionComponent } from 'react'

  const Svg: FunctionComponent<
    ComponentProps<'svg'> & { title?: string; titleId?: string }
  >
  export default Svg
}
