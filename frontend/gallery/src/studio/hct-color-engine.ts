import type { HctColorEngine } from '@nyanpasu/ui/hct-color-picker'
import { argbOf, hctOf } from '@nyanpasu/theme/wasm'

/** The color picker's math, from the WebAssembly theme generator. */
export const hctColorEngine: HctColorEngine = {
  toHct: async (argb) => hctOf(argb),
  fromHct: async (channels) => channels.map(argbOf),
}
