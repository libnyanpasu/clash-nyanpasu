import CloseRounded from '~icons/material-symbols/close-rounded'
import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Input } from '@nyanpasu/ui/input'
import { Kbd } from '@nyanpasu/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { parseHotkey } from '@/utils/parse-hotkey'
import { useLockFn } from '@nyanpasu/hooks'
import type { ClientOs } from '@nyanpasu/platform'
import {
  findHotkeyConflict,
  formatHotkeyKey,
  isSameHotkey,
  type HotkeyMap,
} from './hotkey-utils'

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta'])

function heldModifiers(event: KeyboardEvent<HTMLInputElement>): string[] {
  const modifiers: string[] = []

  if (event.ctrlKey) modifiers.push('CTRL')
  if (event.altKey) modifiers.push('ALT')
  if (event.shiftKey) modifiers.push('SHIFT')
  if (event.metaKey) modifiers.push('CMD')

  return modifiers
}

export type HotkeyFieldProps = {
  func: string
  label: string
  binding: string[]
  hotkeys: HotkeyMap
  clientOs: ClientOs
  disabled?: boolean
  labelFor: (func: string) => string
  onSave: (keys: string[]) => Promise<void>
}

export default function HotkeyField({
  func,
  label,
  binding,
  hotkeys,
  clientOs,
  disabled = false,
  labelFor,
  onSave,
}: HotkeyFieldProps) {
  const [recording, setRecording] = useState(false)
  const [draft, setDraft] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const displayedKeys = recording ? draft : binding
  const conflictFunc =
    recording && draft.length > 0
      ? findHotkeyConflict(hotkeys, func, draft)
      : null
  const conflictLabel = conflictFunc ? labelFor(conflictFunc) : null
  const canClear = binding.length > 0 || draft.length > 0

  const finishRecording = () => {
    setRecording(false)
    setDraft([])
    inputRef.current?.blur()
  }

  const commit = useLockFn(async (keys: string[]) => {
    setSaving(true)

    try {
      await onSave(keys)
      finishRecording()
    } catch (error) {
      setDraft(binding)
      setRecording(false)
      inputRef.current?.blur()

      message(formatError(error), {
        kind: 'error',
        error,
      })
    } finally {
      setSaving(false)
    }
  })

  const handleFocus = () => {
    if (disabled) {
      return
    }

    setRecording(true)
    setDraft([])
  }

  const handleBlur = () => {
    if (recording) {
      setRecording(false)
      setDraft([])
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    event.stopPropagation()

    if (saving) {
      return
    }

    if (event.key === 'Escape') {
      finishRecording()
      return
    }

    if (MODIFIER_KEYS.has(event.key)) {
      setDraft(heldModifiers(event))
      return
    }

    const key = parseHotkey(event.key)

    if (key === 'UNIDENTIFIED') {
      return
    }

    const combo = [...heldModifiers(event), key]
    setDraft(combo)

    if (findHotkeyConflict(hotkeys, func, combo)) {
      return
    }

    if (isSameHotkey(combo, binding)) {
      finishRecording()
      return
    }

    commit(combo)
  }

  const handleClear = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()

    if (recording) {
      finishRecording()
      return
    }

    commit([])
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          data-slot="hotkey-field"
          data-function={func}
          className="w-60"
          onClick={() => inputRef.current?.focus()}
        >
          <Input
            ref={inputRef}
            readOnly
            value=""
            label={
              recording
                ? m.settings_nyanpasu_hotkey_recording_label()
                : undefined
            }
            placeholder={
              displayedKeys.length === 0
                ? recording
                  ? m.settings_nyanpasu_hotkey_recording_placeholder()
                  : m.settings_nyanpasu_hotkey_placeholder_unset()
                : undefined
            }
            aria-label={label}
            aria-invalid={conflictLabel != null ? true : undefined}
            disabled={disabled}
            onFocus={handleFocus}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            startAdornment={
              displayedKeys.length > 0 ? (
                <span
                  data-slot="hotkey-keys"
                  className="flex items-center gap-1"
                >
                  {displayedKeys.map((key) => (
                    <Kbd key={key} data-slot="hotkey-key">
                      {formatHotkeyKey(key, clientOs)}
                    </Kbd>
                  ))}
                </span>
              ) : undefined
            }
            endAdornment={
              canClear ? (
                <Button
                  icon
                  size="xs"
                  variant="basic"
                  aria-label={m.settings_nyanpasu_hotkey_clear()}
                  data-slot="hotkey-clear"
                  disabled={disabled || saving}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={handleClear}
                >
                  <CloseRounded className="size-5" aria-hidden />
                </Button>
              ) : undefined
            }
          />
        </div>
      </TooltipTrigger>

      {conflictLabel != null && (
        <TooltipContent data-slot="hotkey-conflict-tooltip">
          {m.settings_nyanpasu_hotkey_conflict({ action: conflictLabel })}
        </TooltipContent>
      )}
    </Tooltip>
  )
}
