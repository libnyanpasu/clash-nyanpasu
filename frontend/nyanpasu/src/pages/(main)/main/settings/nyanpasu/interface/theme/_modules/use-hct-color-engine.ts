import { useMemo } from 'react'
import type { HctColorEngine } from '@nyanpasu/ui/hct-color-picker'
import { useRpc } from '@nyanpasu/query'

/** The color picker's math, answered by the backend. */
export function useHctColorEngine(): HctColorEngine {
  const rpc = useRpc()

  return useMemo(
    () => ({
      toHct: async (argb) => {
        // The bindings type every float as nullable for NaN, which a color's
        // channels never are.
        const { hue, chroma, tone } = await rpc.getHctColor(argb)

        return { hue: hue ?? 0, chroma: chroma ?? 0, tone: tone ?? 0 }
      },
      fromHct: (channels) => rpc.getColorsFromHct(channels),
    }),
    [rpc],
  )
}
