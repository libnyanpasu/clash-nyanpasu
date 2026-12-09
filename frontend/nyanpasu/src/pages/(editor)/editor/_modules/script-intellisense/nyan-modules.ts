/**
 * Declares the `nyan:` modules (`backend/boa_utils/src/module/builtin.rs`).
 *
 * `nyan:yaml`, `nyan:es-toolkit`, `nyan:dedent` and `nyan:js-base64` forward to
 * the declarations of the npm package version the engine embeds
 * (`BUILTIN_MODULE_DECLARATIONS`). `nyan:utils` is local to the engine
 * (`builtin/utils.js`), so it is written here. The embedded yaml and dedent
 * bundles also export a default, which their typings lack.
 */
export const NYAN_MODULES_DTS = `
declare module 'nyan:utils' {
  /**
   * Parses a YAML template literal. Interpolations are inserted as text and
   * common indentation is removed.
   *
   * @example
   * const proxy = yaml\`
   *   name: demo
   *   type: ss
   * \`
   */
  export function yaml(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): any
}

declare module 'nyan:yaml' {
  import * as YAML from 'yaml'
  export * from 'yaml'
  export default YAML
}

declare module 'nyan:es-toolkit' {
  export * from 'es-toolkit'
}

declare module 'nyan:dedent' {
  import dedent from 'dedent'
  export * from 'dedent'
  export default dedent
}

declare module 'nyan:js-base64' {
  export * from 'js-base64'
}
`
