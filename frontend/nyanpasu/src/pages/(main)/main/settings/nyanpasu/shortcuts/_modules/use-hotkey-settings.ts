import { isEqual } from 'es-toolkit'
import { useEffect, useState } from 'react'
import { useLockFn } from '@nyanpasu/hooks'
import { useHotkeyFunctions, useHotkeys } from '@nyanpasu/query'
import {
  parseHotkeyList,
  serializeHotkeyMap,
  type HotkeyMap,
} from './hotkey-utils'

export function useHotkeySettings() {
  const { data: functions = [] } = useHotkeyFunctions()
  const { data: hotkeyStrings = [], mutate: patchHotkeys } = useHotkeys()
  const [hotkeys, setHotkeys] = useState<HotkeyMap>({})

  useEffect(() => {
    const next = parseHotkeyList(hotkeyStrings)
    setHotkeys((previous) => (isEqual(previous, next) ? previous : next))
  }, [hotkeyStrings])

  const save = useLockFn(async (next: HotkeyMap) => {
    await patchHotkeys(serializeHotkeyMap(next))
    setHotkeys(next)
  })

  const setHotkey = useLockFn(async (func: string, keys: string[]) => {
    await save({ ...hotkeys, [func]: keys })
  })

  const configuredCount = functions.filter(
    (func) => (hotkeys[func]?.length ?? 0) > 0,
  ).length

  return {
    functions,
    hotkeys,
    setHotkey,
    configuredCount,
    total: functions.length,
  }
}
