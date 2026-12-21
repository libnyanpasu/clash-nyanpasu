import ArrowDropDown from '~icons/material-symbols/arrow-drop-down-rounded'
import Check from '~icons/material-symbols/check-rounded'
import ErrorOutline from '~icons/material-symbols/error-outline-rounded'
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { FieldError, useField } from './field'
import { Input } from './input'
import { launcherMenuChipClassName } from './launcher-menu'
import { menuItemVariants } from './menu-surface'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  type PopoverSurfaceVariant,
} from './popover'

export type InputSelectNumericRule = {
  kind: 'integer' | 'decimal'
  min?: number
  max?: number
  decimalScale?: number
  allowNegative?: boolean
  validate?: (value: number) => string | null | undefined
}

export type InputSelectValidationError =
  | { code: 'required' | 'format' }
  | { code: 'min'; min: number }
  | { code: 'max'; max: number }
  | { code: 'precision'; decimalScale: number }
  | { code: 'custom'; message: string }

function allowsNegative(rule: InputSelectNumericRule) {
  return rule.allowNegative ?? (rule.min ?? 0) < 0
}

// Incomplete signs, decimal points and prefixes below min are valid drafts.
function acceptsDraft(raw: string, rule: InputSelectNumericRule) {
  if (!allowsNegative(rule) && raw.startsWith('-')) return false

  return rule.kind === 'integer'
    ? /^[+-]?\d*$/.test(raw)
    : /^[+-]?\d*\.?\d*$/.test(raw)
}

function parseDraft(
  raw: string,
  rule: InputSelectNumericRule,
): number | InputSelectValidationError {
  if (!raw) return { code: 'required' }

  const value = Number(raw)
  if (!acceptsDraft(raw, rule) || !Number.isFinite(value))
    return { code: 'format' }
  if (rule.kind === 'integer' && !Number.isSafeInteger(value))
    return { code: 'format' }
  if (rule.min != null && value < rule.min)
    return { code: 'min', min: rule.min }
  if (rule.max != null && value > rule.max)
    return { code: 'max', max: rule.max }
  if (
    rule.decimalScale != null &&
    (raw.split('.')[1]?.length ?? 0) > rule.decimalScale
  ) {
    return { code: 'precision', decimalScale: rule.decimalScale }
  }

  return value
}

export interface InputSelectProps {
  value?: number
  defaultValue?: number
  onValueChange?: (value: number) => void
  rule: InputSelectNumericRule
  formatError: (error: InputSelectValidationError) => string
  unit?: string
  variant?: 'chip' | 'outlined' | 'filled'
  invalidBlurBehavior?: 'keep' | 'revert'
  onRevertInvalid?: (reason: string, attempted: string) => void
  disabled?: boolean
  children: ReactNode
}

function useInputSelectState({
  value,
  defaultValue,
  onValueChange,
  rule,
  formatError,
  unit,
  variant = 'outlined',
  invalidBlurBehavior = 'revert',
  onRevertInvalid,
  disabled,
}: InputSelectProps) {
  const field = useField()
  const id = useId()
  const [committed, setCommitted] = useControllableState<number | undefined>({
    prop: value,
    defaultProp: defaultValue,
    onChange: (next) => {
      if (next != null) onValueChange?.(next)
    },
  })
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const raw = draft ?? String(committed ?? '')
  const parsed = parseDraft(raw, rule)
  const unavailable = disabled || field?.disabled

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    setActive(undefined)
  }

  const edit = (text?: string) => {
    setDraft(text)
    setError(undefined)
    setActive(undefined)
  }

  const commit = (source: 'blur' | 'enter' | 'option', text = raw) => {
    handleOpenChange(false)
    if (unavailable || input.current?.matches(':disabled')) return
    if (source === 'blur' && draft == null) return

    let result = parseDraft(text, rule)
    if (typeof result === 'number') {
      const message = rule.validate?.(result)
      if (message) result = { code: 'custom', message }
    }

    if (typeof result !== 'number') {
      const reason = formatError(result)
      if (source === 'blur' && invalidBlurBehavior === 'revert') {
        edit()
        onRevertInvalid?.(reason, text)
      } else {
        setDraft(text)
        setError(reason)
      }
      return
    }

    edit()
    if (committed !== result) setCommitted(result)
  }

  // Read the rendered order, including the optional custom value and dynamic disabled states.
  const navigate = (direction: number) => {
    const options = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [],
    )
    if (!options.length) return

    const index = options.findIndex((option) => option.id === active)
    const matched = options.find(
      (option) => option.getAttribute('aria-selected') === 'true',
    )
    const option =
      index < 0
        ? (matched ?? options[0])
        : options[(index + direction + options.length) % options.length]
    setActive(option.id)
    option.scrollIntoView({ block: 'nearest' })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault()
        if (open) navigate(event.key === 'ArrowDown' ? 1 : -1)
        else {
          handleOpenChange(true)
          requestAnimationFrame(() => navigate(1))
        }
        break
      case 'Enter': {
        event.preventDefault()
        const option = active && document.getElementById(active)
        if (open && option && option.matches(':enabled')) option.click()
        else commit('enter')
        break
      }
      case 'Escape':
        if (!open && draft == null) return
        event.preventDefault()
        event.stopPropagation()
        if (open) handleOpenChange(false)
        else edit()
    }
  }

  return {
    input,
    list,
    unit,
    variant,
    rule,
    raw,
    parsed,
    committed,
    active,
    disabled: unavailable,
    id: field?.id ?? id,
    listId: id + '-list',
    errorId: id + '-error',
    unitId: id + '-unit',
    open: open && !unavailable,
    handleOpenChange,
    edit,
    commit,
    handleKeyDown,
    error,
  }
}

const InputSelectContext = createContext<ReturnType<
  typeof useInputSelectState
> | null>(null)

function useInputSelect() {
  const context = useContext(InputSelectContext)
  if (!context) throw new Error('InputSelect parts must be inside InputSelect')

  return context
}

export function InputSelect(props: InputSelectProps) {
  const state = useInputSelectState(props)

  return (
    <InputSelectContext.Provider value={state}>
      <Popover open={state.open} onOpenChange={state.handleOpenChange}>
        {props.children}
      </Popover>
    </InputSelectContext.Provider>
  )
}

type ControlProps = {
  label?: string
  'aria-label'?: string
  'aria-describedby'?: string
  placeholder?: string
  toggleLabel: string
  className?: string
}

export function InputSelectControl({
  label,
  toggleLabel,
  className,
  ...props
}: ControlProps) {
  const {
    input,
    id,
    unit,
    unitId,
    listId,
    errorId,
    open,
    active,
    rule,
    variant,
    disabled,
    raw,
    error,
    handleOpenChange,
    edit,
    commit,
    handleKeyDown,
  } = useInputSelect()
  const field = useField()
  const chip = variant === 'chip'
  const describedBy = [
    props['aria-describedby'],
    field?.descriptionId,
    unit && unitId,
    field?.invalid && field.errorId,
    error && errorId,
  ]
    .filter(Boolean)
    .join(' ')

  const inputProps: ComponentProps<'input'> = {
    ...props,
    id,
    ref: input,
    disabled,
    value: raw,
    role: 'combobox',
    autoComplete: 'off',
    required: field?.required,
    inputMode:
      rule.kind === 'integer' && !allowsNegative(rule) ? 'numeric' : 'decimal',
    enterKeyHint: 'done',
    'aria-label': props['aria-label'] ?? label,
    'aria-invalid': Boolean(error || field?.invalid),
    'aria-describedby': describedBy || undefined,
    'aria-expanded': open,
    'aria-controls': open ? listId : undefined,
    'aria-autocomplete': 'none',
    'aria-activedescendant': open ? active : undefined,
    onFocus: (event) => {
      event.target.select()
      handleOpenChange(true)
    },
    onClick: () => {
      if (!open) handleOpenChange(true)
    },
    onKeyDown: handleKeyDown,
    onBlur: () => commit('blur'),
    onChange: (event) => {
      const text = event.target.value
      if (acceptsDraft(text, rule)) edit(text)
    },
    onPaste: (event) => {
      const target = event.currentTarget
      let text = event.clipboardData.getData('text').trim()
      if (unit && text.endsWith(unit)) text = text.slice(0, -unit.length).trim()
      const next =
        raw.slice(0, target.selectionStart ?? 0) +
        text +
        raw.slice(target.selectionEnd ?? raw.length)
      event.preventDefault()
      if (acceptsDraft(next, rule)) edit(next)
    },
  }

  const adornment = (
    <>
      {unit && (
        <label
          id={unitId}
          htmlFor={id}
          data-slot="input-select-unit"
          className="cursor-text select-none"
        >
          {unit}
        </label>
      )}
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        data-slot="input-select-toggle"
        aria-expanded={open}
        aria-label={toggleLabel}
        aria-controls={open ? listId : undefined}
        aria-haspopup="listbox"
        className={cn(
          'relative flex size-8 shrink-0 items-center justify-center rounded-full',
          'hover:bg-on-surface/8 active:bg-on-surface/12 disabled:cursor-not-allowed pointer-coarse:size-12',
          chip &&
            'ms-1 before:absolute before:start-0 before:h-4 before:border-s before:border-current/25',
        )}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          input.current?.focus()
          handleOpenChange(!open)
        }}
      >
        <ArrowDropDown
          aria-hidden
          className={cn(
            'size-5 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
    </>
  )

  return (
    <PopoverAnchor asChild>
      <div
        data-slot="input-select-control"
        className={cn(
          'has-disabled:cursor-not-allowed has-disabled:opacity-38',
          chip && launcherMenuChipClassName,
          chip && [
            'flex max-w-38 min-w-24 items-center gap-1 pe-0 tabular-nums pointer-coarse:h-12',
            'outline-outline/25 focus-within:bg-surface-container-lowest focus-within:text-on-surface outline',
            'focus-within:outline-primary focus-within:outline-2',
            'has-aria-invalid:bg-error-container has-aria-invalid:text-on-error-container has-aria-invalid:outline-error',
          ],
          className,
        )}
      >
        {chip ? (
          <>
            <input
              {...inputProps}
              data-slot="input-select-input"
              className={cn(
                'h-full min-w-0 flex-1 bg-transparent outline-hidden pointer-coarse:text-base',
                unit ? 'text-end' : 'text-center',
              )}
              style={{ width: Math.max(2, raw.length) + 'ch' }}
              size={Math.max(2, raw.length)}
            />
            {adornment}
          </>
        ) : (
          <Input
            {...inputProps}
            variant={variant}
            label={label}
            data-slot="input-select-input"
            endAdornment={adornment}
          />
        )}
      </div>
    </PopoverAnchor>
  )
}

export function InputSelectContent({
  children,
  align = 'end',
  surface,
  renderCustomAction,
}: {
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  surface?: PopoverSurfaceVariant
  renderCustomAction?: (value: string) => ReactNode
}) {
  const {
    id: controlId,
    input,
    list,
    listId,
    parsed,
    committed,
    unit,
    commit,
    active,
  } = useInputSelect()
  const custom =
    typeof parsed === 'number' &&
    parsed !== committed &&
    !Children.toArray(children).some(
      (child) =>
        isValidElement<InputSelectOptionProps>(child) &&
        child.props.value === parsed,
    )

  return (
    <PopoverContent
      align={align}
      surface={surface}
      shape="large"
      sideOffset={6}
      collisionPadding={8}
      role="presentation"
      className="w-max min-w-44"
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
      onEscapeKeyDown={(event) => event.preventDefault()}
      onInteractOutside={(event) => {
        if (
          input.current
            ?.closest('[data-slot=input-select-control]')
            ?.contains(event.target as Node)
        )
          event.preventDefault()
      }}
    >
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-labelledby={controlId}
        data-slot="input-select-content"
        className="min-h-0 overflow-y-auto p-1"
        onMouseDown={(event) => event.preventDefault()}
      >
        {custom && renderCustomAction && (
          <button
            type="button"
            tabIndex={-1}
            id={listId + '-custom'}
            role="option"
            aria-selected={false}
            data-slot="input-select-custom-action"
            data-highlighted={active === listId + '-custom' || undefined}
            className={cn(
              menuItemVariants({ density: 'compact' }),
              'text-primary w-full font-medium pointer-coarse:min-h-12',
              active === listId + '-custom' &&
                'outline-primary outline-2 -outline-offset-2',
            )}
            onClick={() => commit('enter')}
          >
            {renderCustomAction(formatValue(parsed, unit))}
          </button>
        )}
        {children}
      </div>
    </PopoverContent>
  )
}

function formatValue(value: number, unit?: string) {
  return unit ? `${value} ${unit}` : String(value)
}

interface InputSelectOptionProps {
  value: number
  badge?: ReactNode
  disabled?: boolean
  children?: ReactNode
}

export function InputSelectOption({
  value,
  badge,
  disabled,
  children,
}: InputSelectOptionProps) {
  const { committed, parsed, active, commit, unit } = useInputSelect()
  const id = useId()
  const selected = parsed === value

  return (
    <button
      id={id}
      role="option"
      type="button"
      tabIndex={-1}
      aria-selected={selected}
      disabled={disabled}
      data-slot="input-select-option"
      data-disabled={disabled || undefined}
      data-highlighted={active === id || undefined}
      className={cn(
        menuItemVariants({ density: 'compact' }),
        'w-full tabular-nums pointer-coarse:min-h-12',
        selected && 'bg-secondary-container text-on-secondary-container',
        active === id && 'outline-primary outline-2 -outline-offset-2',
      )}
      onClick={() => commit('option', String(value))}
    >
      <Check
        aria-hidden
        className={cn('size-4 shrink-0', committed !== value && 'invisible')}
      />
      {children ?? formatValue(value, unit)}
      {badge && <span className="text-xs">{badge}</span>}
    </button>
  )
}

export function InputSelectError() {
  const { errorId, error } = useInputSelect()

  return (
    <FieldError
      id={errorId}
      data-slot="input-select-error"
      className="bg-error-container text-on-error-container rounded-medium flex items-center gap-2 px-3 py-2"
    >
      {error && (
        <>
          <ErrorOutline className="size-4 shrink-0" aria-hidden />
          {error}
        </>
      )}
    </FieldError>
  )
}
