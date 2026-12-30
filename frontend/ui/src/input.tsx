import VisibilityOffRounded from '~icons/material-symbols/visibility-off-rounded'
import VisibilityRounded from '~icons/material-symbols/visibility-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import {
  ChangeEvent,
  ComponentProps,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useField } from './field'

export const inputContainerVariants = cva(
  [
    'group relative box-border inline-flex w-full flex-auto items-baseline',
    'cursor-pointer',
    'px-4 py-4 outline-none',
    // TODO: size variants, fix this
    // Each height has a matching minimum: `flex-auto` would otherwise let a
    // short flex column, such as a scrolling dialog body, squash the field.
    'flex h-14 min-h-14 items-center justify-between',
    'text-on-surface',
  ],
  {
    variants: {
      variant: {
        filled: [
          'rounded-t-medium bg-surface-container-highest',
          'has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary has-[:focus-visible]:-outline-offset-2',
        ],
        // outlined renders its notched border via inputLabelFieldsetVariants
        outlined: '',
        underlined: 'h-12 min-h-12 bg-transparent px-0 py-2',
      },
      haveLabel: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'outlined',
        haveLabel: true,
        // Keep the notched border at top-2 and the floating label at top-0
        // inside the container box so overflow-hidden / scroll ancestors never
        // clip the label.
        className: 'h-16 min-h-16 pt-2 pb-0',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      haveLabel: false,
    },
  },
)

export type InputContainerVariants = VariantProps<typeof inputContainerVariants>

export const inputVariants = cva(
  [
    'peer',
    'min-w-0 flex-1 w-full border-none p-0',
    'bg-transparent outline-hidden',
    'transition-[margin] duration-150 motion-reduce:transition-none',
  ],
  {
    variants: {
      variant: {
        filled: '',
        outlined: '',
        underlined: 'text-base',
      },
      haveValue: {
        true: '',
        false: '',
      },
      haveLabel: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        // The resting label sits where the placeholder renders, so the
        // placeholder shows only once focus or a leading adornment floats the
        // label. `!important` beats normalize.css's unlayered
        // `::-webkit-input-placeholder` color.
        haveLabel: true,
        haveValue: false,
        className: 'not-focus:placeholder:text-transparent!',
      },
      {
        variant: 'filled',
        haveValue: true,
        haveLabel: true,
        className: 'mt-3!',
      },
      {
        variant: 'filled',
        haveLabel: true,
        className: 'focus:mt-3!',
      },
      {
        variant: 'underlined',
        haveValue: true,
        haveLabel: true,
        className: 'mt-3!',
      },
      {
        variant: 'underlined',
        haveLabel: true,
        className: 'focus:mt-3!',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      haveValue: false,
      haveLabel: false,
    },
  },
)

export type InputVariants = VariantProps<typeof inputVariants>

export const inputLabelVariants = cva(
  [
    'pointer-events-none absolute start-4 top-4 select-none',
    'text-on-surface-variant text-base',
    'transition-[top,font-size,color] duration-150 motion-reduce:transition-none',
  ],
  {
    variants: {
      variant: {
        filled: [
          'group-data-[state=open]:top-1.5',
          'group-data-[state=open]:text-xs group-data-[state=open]:text-primary',
          'peer-focus:top-1.5 peer-focus:text-xs peer-focus:text-primary',
          'peer-aria-invalid:text-error',
        ],
        outlined: [
          'top-6',
          'group-data-[state=open]:top-0',
          'group-data-[state=open]:text-xs group-data-[state=open]:text-primary',
          'peer-focus:top-0 peer-focus:text-xs peer-focus:text-primary',
          'peer-aria-invalid:text-error',
        ],
        underlined: [
          'start-0 top-3 text-on-surface-variant',
          'group-data-[state=open]:top-0',
          'group-data-[state=open]:text-xs group-data-[state=open]:text-primary',
          'peer-focus:top-0 peer-focus:text-xs peer-focus:text-primary',
          'peer-aria-invalid:text-error',
        ],
      },
      focus: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'filled',
        focus: true,
        className: 'top-1.5 text-xs',
      },
      {
        variant: 'outlined',
        focus: true,
        className: 'top-0 text-xs',
      },
      {
        variant: 'underlined',
        focus: true,
        className: 'top-0 text-xs',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      focus: false,
    },
  },
)

export type InputLabelVariants = VariantProps<typeof inputLabelVariants>

export const inputLabelFieldsetVariants = cva(
  [
    'pointer-events-none absolute inset-x-0 bottom-0 m-0 min-w-0 p-0 text-start',
    'rounded-medium',
  ],
  {
    variants: {
      variant: {
        // only for outlined variant
        filled: 'hidden',
        underlined: 'hidden',
        outlined: '',
      },
      layer: {
        base: [
          'border border-outline-variant',
          'peer-aria-invalid:border-error',
        ],
        focus: [
          'border-2 border-primary opacity-0',
          'transition-opacity duration-150 motion-reduce:transition-none',
          'peer-focus:opacity-100 group-data-[state=open]:opacity-100',
          'peer-aria-invalid:border-error',
        ],
      },
      haveLabel: {
        true: 'top-2',
        false: 'top-0',
      },
      haveValue: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'outlined',
        haveValue: false,
        className: 'peer-focus:*:block',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      layer: 'base',
      haveLabel: false,
      haveValue: false,
    },
  },
)

export type InputLabelFieldsetVariants = VariantProps<
  typeof inputLabelFieldsetVariants
>

export const inputLabelLegendVariants = cva(
  'invisible h-0 max-w-full overflow-hidden px-1 text-xs leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        // only for outlined variant
        filled: 'hidden',
        underlined: 'hidden',
        outlined: '',
      },
      layer: {
        // Align both 1px and 2px border notches at 12px from the outer edge so
        // the 12px rounded-medium corner arc stays intact with zero shift.
        base: 'ms-[11px]',
        focus: 'ms-[10px]',
      },
      haveValue: {
        true: 'block',
        false: 'hidden',
      },
    },
    defaultVariants: {
      variant: 'outlined',
      layer: 'base',
      haveValue: false,
    },
  },
)

export type InputLabelLegendVariants = VariantProps<
  typeof inputLabelLegendVariants
>

export const inputLineVariants = cva('', {
  variants: {
    variant: {
      filled: [
        'pointer-events-none absolute inset-x-0 bottom-0 h-px w-full bg-outline-variant',
        // pseudo elements overlay parent element without affecting layout
        'after:absolute after:inset-x-0 after:bottom-0 after:z-10 after:h-0.5',
        "after:origin-center after:scale-x-0 after:bg-primary after:opacity-0 after:content-['']",
        'after:transition-[transform,opacity] after:duration-200 motion-reduce:after:transition-none',
        // sync parent group state, state from radix-ui
        'group-data-[state=open]:after:scale-x-100',
        'group-data-[state=open]:after:opacity-100',
        'peer-focus:after:scale-x-100',
        'peer-focus:after:opacity-100',
        'peer-aria-invalid:bg-error peer-aria-invalid:after:bg-error',
      ],
      // hidden line for outlined variant
      outlined: 'hidden',
      underlined: [
        'pointer-events-none absolute inset-x-0 bottom-0 h-px w-full bg-outline',
        'after:absolute after:inset-x-0 after:bottom-0 after:z-10 after:h-0.5',
        "after:origin-center after:scale-x-0 after:bg-primary after:opacity-0 after:content-['']",
        'after:transition-[transform,opacity] after:duration-200 motion-reduce:after:transition-none',
        'group-data-[state=open]:after:scale-x-100',
        'group-data-[state=open]:after:opacity-100',
        'peer-focus:after:scale-x-100',
        'peer-focus:after:opacity-100',
        'peer-aria-invalid:bg-error peer-aria-invalid:after:bg-error',
      ],
    },
  },
  defaultVariants: {
    variant: 'outlined',
  },
})

export type InputLineVariants = VariantProps<typeof inputLineVariants>

const OutlinedNotchFieldsets = ({
  variant,
  label,
  haveLabel,
  haveValue,
}: {
  variant: InputContainerVariants['variant']
  label?: ReactNode
  haveLabel: boolean
  haveValue: boolean
}) => {
  if (variant !== 'outlined') {
    return null
  }

  return (
    <>
      <fieldset
        aria-hidden="true"
        className={cn(
          inputLabelFieldsetVariants({
            variant,
            layer: 'base',
            haveLabel,
            haveValue,
          }),
        )}
      >
        {label && (
          <legend
            className={inputLabelLegendVariants({
              variant,
              layer: 'base',
              haveValue,
            })}
          >
            {label}
          </legend>
        )}
      </fieldset>

      <fieldset
        aria-hidden="true"
        className={cn(
          inputLabelFieldsetVariants({
            variant,
            layer: 'focus',
            haveLabel,
            haveValue,
          }),
        )}
      >
        {label && (
          <legend
            className={inputLabelLegendVariants({
              variant,
              layer: 'focus',
              haveValue,
            })}
          >
            {label}
          </legend>
        )}
      </fieldset>
    </>
  )
}

type InputContextType = {
  haveLabel?: boolean
  haveValue?: boolean
} & InputContainerVariants

const InputContext = createContext<InputContextType | null>(null)

const useInputContext = () => {
  const context = useContext(InputContext)

  if (!context) {
    throw new Error('InputContext is undefined')
  }

  return context
}

export const InputContainer = ({
  className,
  ...props
}: ComponentProps<'div'>) => {
  const { variant, haveLabel } = useInputContext()

  return (
    <div
      className={cn(
        inputContainerVariants({
          variant,
          haveLabel,
        }),
        className,
      )}
      {...props}
    />
  )
}

export const InputLine = ({ className, ...props }: ComponentProps<'input'>) => {
  const { variant } = useInputContext()

  return (
    <div
      className={cn(
        inputLineVariants({
          variant,
        }),
        className,
      )}
      {...props}
    />
  )
}

export type InputProps = ComponentProps<'input'> & {
  label?: string
  /** Optional leading icon or prefix rendered inside the field container. */
  startAdornment?: ReactNode
  /** Optional trailing icon, suffix, or action rendered inside the field container. */
  endAdornment?: ReactNode
} & InputContainerVariants

type InputBaseProps = InputProps & {
  rootSlot?: string
}

const InputBase = ({
  variant = 'outlined',
  className,
  label,
  startAdornment,
  endAdornment,
  rootSlot = 'input',
  children,
  onChange,
  id,
  disabled,
  required,
  'aria-invalid': ariaInvalid,
  ...props
}: InputBaseProps) => {
  const field = useField()
  const [haveValue, setHaveValue] = useState(() =>
    Boolean(props.value || props.defaultValue),
  )

  const legendLabel = useMemo<ReactNode>(() => {
    if (label) {
      return label
    }

    if (
      isValidElement<{ children?: ReactNode }>(children) &&
      typeof children.type !== 'string' &&
      'displayName' in children.type &&
      children.type.displayName === InputLabel.displayName
    ) {
      return children.props.children
    }

    return undefined
  }, [label, children])

  const haveLabel = Boolean(legendLabel)
  const hasStartAdornment = startAdornment != null
  const hasEndAdornment = endAdornment != null
  const hasAdornment = hasStartAdornment || hasEndAdornment
  // Float the label into the notch whenever a leading adornment is present so
  // it never collides with the resting label or notched border.
  const isLabelFloated = haveValue || hasStartAdornment

  useEffect(() => {
    setHaveValue(Boolean(props.value || props.defaultValue))
  }, [props.value, props.defaultValue])

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setHaveValue(event.target.value.length > 0)
    onChange?.(event)
  }

  return (
    <InputContext.Provider
      value={{
        haveLabel,
        haveValue: isLabelFloated,
        variant,
      }}
    >
      <InputContainer
        data-slot={rootSlot}
        className={cn(hasAdornment && 'gap-2')}
      >
        {hasStartAdornment && (
          <span
            data-slot="input-start-adornment"
            className="text-on-surface-variant flex shrink-0 items-center"
          >
            {startAdornment}
          </span>
        )}

        <input
          id={id ?? field?.id}
          disabled={disabled ?? field?.disabled}
          required={required ?? field?.required}
          aria-invalid={ariaInvalid ?? (field?.invalid ? true : undefined)}
          className={cn(
            inputVariants({
              variant,
              haveValue: isLabelFloated,
              haveLabel,
            }),
            className,
          )}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={handleChange}
          {...props}
        />

        {hasEndAdornment && (
          <span
            data-slot="input-end-adornment"
            className="text-on-surface-variant flex shrink-0 items-center"
          >
            {endAdornment}
          </span>
        )}

        <OutlinedNotchFieldsets
          variant={variant}
          label={legendLabel}
          haveLabel={haveLabel}
          haveValue={isLabelFloated}
        />

        {label && <InputLabel>{label}</InputLabel>}

        {children}

        <InputLine />
      </InputContainer>
    </InputContext.Provider>
  )
}

/**
 * M3E text input field. Defaults to the recommended `outlined` variant;
 * `filled` and `underlined` are retained only for dense or inline layouts where
 * an outline cannot fit.
 */
export const Input = (props: InputProps) => {
  return <InputBase rootSlot="input" {...props} />
}

Input.displayName = 'Input'

export type PasswordInputProps = Omit<InputProps, 'type'> & {
  /** Accessible label for the visibility toggle button. */
  toggleLabel?: string
  /** Initial visibility state for uncontrolled usage. */
  defaultVisible?: boolean
}

/**
 * Password input built on `Input` with a built-in visibility toggle button.
 */
export const PasswordInput = ({
  toggleLabel = 'Toggle password visibility',
  defaultVisible = false,
  autoComplete = 'current-password',
  disabled,
  endAdornment,
  ...props
}: PasswordInputProps) => {
  const [visible, setVisible] = useState(defaultVisible)

  const toggleButton = (
    <button
      type="button"
      data-slot="password-input-toggle"
      aria-label={toggleLabel}
      aria-pressed={visible}
      disabled={disabled}
      onClick={() => setVisible((current) => !current)}
      className={cn(
        'text-on-surface-variant -me-2 grid size-8 shrink-0 cursor-pointer place-content-center rounded-full',
        'hover:bg-on-surface/8 transition-colors motion-reduce:transition-none',
        'focus-visible:outline-primary outline-none focus-visible:outline-2',
        'disabled:cursor-not-allowed disabled:opacity-38',
      )}
    >
      {visible ? (
        <VisibilityOffRounded aria-hidden="true" className="size-5" />
      ) : (
        <VisibilityRounded aria-hidden="true" className="size-5" />
      )}
    </button>
  )

  return (
    <InputBase
      rootSlot="password-input"
      type={visible ? 'text' : 'password'}
      autoComplete={autoComplete}
      disabled={disabled}
      endAdornment={
        endAdornment != null ? (
          <span className="flex items-center gap-1">
            {endAdornment}
            {toggleButton}
          </span>
        ) : (
          toggleButton
        )
      }
      {...props}
    />
  )
}

PasswordInput.displayName = 'PasswordInput'

export const InputLabel = ({
  className,
  ...props
}: ComponentProps<'label'>) => {
  const { haveValue, variant } = useInputContext()

  return (
    <label
      className={cn(
        inputLabelVariants({
          variant,
          focus: haveValue,
        }),
        className,
      )}
      {...props}
    />
  )
}

InputLabel.displayName = 'InputLabel'

export type NumericInputProps = Omit<
  ComponentProps<'input'>,
  'onChange' | 'value' | 'defaultValue' | 'type'
> & {
  value?: number | null
  defaultValue?: number | null
  onChange?: (value: number | null) => void
  label?: string
  min?: number
  max?: number
  decimalScale?: number
  allowNegative?: boolean
} & InputContainerVariants

/**
 * Numeric input built on `Input`. Defaults to the recommended `outlined`
 * variant; `filled` and `underlined` are retained for dense or inline rows.
 */
export const NumericInput = ({
  label,
  variant,
  className,
  onChange,
  value,
  defaultValue,
  min,
  max,
  decimalScale,
  allowNegative = true,
  ...props
}: NumericInputProps) => {
  const [inputValue, setInputValue] = useState<string>(() => {
    const initialValue = value ?? defaultValue
    return initialValue != null ? String(initialValue) : ''
  })

  useEffect(() => {
    setInputValue(value != null ? String(value) : '')
  }, [value])

  const validateAndFormatValue = (numValue: number): number => {
    let validated = numValue

    if (!allowNegative && validated < 0) {
      validated = 0
    }

    if (min != null && validated < min) {
      validated = min
    }

    if (max != null && validated > max) {
      validated = max
    }

    if (decimalScale != null) {
      validated = Number(validated.toFixed(decimalScale))
    }

    return validated
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value

    // Allow empty string
    if (rawValue === '') {
      setInputValue('')
      onChange?.(null)
      return
    }

    // Allow minus sign for negative numbers
    if (rawValue === '-' && allowNegative) {
      setInputValue('-')
      return
    }

    // Allow decimal point
    if (rawValue.endsWith('.') || rawValue.endsWith(',')) {
      setInputValue(rawValue)
      return
    }

    const numValue = Number(rawValue)

    // Check if it's a valid number
    if (!isNaN(numValue)) {
      setInputValue(rawValue)

      // Only validate and callback when it's a complete number
      if (!rawValue.endsWith('.') && !rawValue.endsWith(',')) {
        const validated = validateAndFormatValue(numValue)
        onChange?.(validated)
      }
    }
  }

  const handleBlur = () => {
    if (inputValue === '' || inputValue === '-') {
      setInputValue('')
      onChange?.(null)
      return
    }

    const numValue = Number(inputValue)
    if (!isNaN(numValue)) {
      const validated = validateAndFormatValue(numValue)
      setInputValue(String(validated))
      onChange?.(validated)
    }
  }

  return (
    <Input
      label={label}
      variant={variant}
      className={className}
      value={inputValue}
      onChange={handleChange}
      onBlur={handleBlur}
      type="text"
      inputMode="decimal"
      {...props}
    />
  )
}

NumericInput.displayName = 'NumericInput'

export const textareaContainerVariants = cva(
  [
    'group relative box-border flex w-full flex-auto items-start',
    'text-on-surface outline-none',
  ],
  {
    variants: {
      variant: {
        filled: [
          'rounded-t-medium bg-surface-container-highest px-4 py-3',
          'has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary has-[:focus-visible]:-outline-offset-2',
        ],
        // outlined renders its notched border via inputLabelFieldsetVariants
        outlined: 'px-4 py-3',
        underlined: 'bg-transparent px-0 py-2',
      },
      haveLabel: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'outlined',
        haveLabel: true,
        className: 'pt-5 pb-3',
      },
      {
        variant: 'filled',
        haveLabel: true,
        className: 'pt-6 pb-3',
      },
      {
        variant: 'underlined',
        haveLabel: true,
        className: 'pt-5 pb-2',
      },
    ],
    defaultVariants: {
      variant: 'outlined',
      haveLabel: false,
    },
  },
)

export type TextareaProps = ComponentProps<'textarea'> & {
  label?: string
  variant?: InputContainerVariants['variant']
}

/**
 * M3E multi-line text field. Defaults to the recommended `outlined` variant;
 * `filled` and `underlined` are retained for constrained inline editors.
 */
export const Textarea = ({
  variant = 'outlined',
  className,
  label,
  rows = 3,
  onChange,
  id,
  disabled,
  required,
  'aria-invalid': ariaInvalid,
  ...props
}: TextareaProps) => {
  const field = useField()
  const [haveValue, setHaveValue] = useState(() =>
    Boolean(props.value || props.defaultValue),
  )

  const haveLabel = Boolean(label)

  useEffect(() => {
    setHaveValue(Boolean(props.value || props.defaultValue))
  }, [props.value, props.defaultValue])

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setHaveValue(event.target.value.length > 0)
    onChange?.(event)
  }

  return (
    <InputContext.Provider
      value={{
        haveLabel,
        haveValue,
        variant,
      }}
    >
      <div
        data-slot="textarea"
        className={textareaContainerVariants({ variant, haveLabel })}
      >
        <textarea
          id={id ?? field?.id}
          disabled={disabled ?? field?.disabled}
          required={required ?? field?.required}
          aria-invalid={ariaInvalid ?? (field?.invalid ? true : undefined)}
          rows={rows}
          className={cn(
            'peer w-full resize-y border-none bg-transparent p-0 text-base leading-relaxed outline-hidden',
            haveLabel && 'not-focus:placeholder:text-transparent!',
            className,
          )}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={handleChange}
          {...props}
        />

        <OutlinedNotchFieldsets
          variant={variant}
          label={label}
          haveLabel={haveLabel}
          haveValue={haveValue}
        />

        {label && <InputLabel>{label}</InputLabel>}

        <InputLine />
      </div>
    </InputContext.Provider>
  )
}

Textarea.displayName = 'Textarea'
