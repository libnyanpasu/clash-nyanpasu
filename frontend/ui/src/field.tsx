import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence } from 'motion/react'
import { Label as LabelPrimitive } from 'radix-ui'
import {
  createContext,
  useContext,
  useId,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { AnimatedItem } from './animated-item'

export const labelVariants = cva([
  'text-on-surface text-sm leading-5 font-medium select-none',
  'peer-disabled:cursor-not-allowed peer-disabled:opacity-38',
])

export type LabelProps = ComponentProps<typeof LabelPrimitive.Root> & {
  /** Renders a visual required marker while keeping semantics on the control. */
  required?: boolean
}

export function Label({ required, className, children, ...props }: LabelProps) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(labelVariants(), className)}
      {...props}
    >
      {children}

      {required && (
        <span aria-hidden="true" className="text-error ms-0.5">
          *
        </span>
      )}
    </LabelPrimitive.Root>
  )
}

export interface FieldContextValue {
  id: string
  descriptionId: string
  errorId: string
  invalid: boolean
  disabled: boolean
  required: boolean
}

const FieldContext = createContext<FieldContextValue | null>(null)

export function useField(): FieldContextValue | null {
  return useContext(FieldContext)
}

export interface FieldProps extends ComponentProps<'div'> {
  /** Optional explicit control id; generates a stable id when omitted. */
  controlId?: string
  invalid?: boolean
  disabled?: boolean
  required?: boolean
}

export function Field({
  controlId,
  invalid = false,
  disabled = false,
  required = false,
  className,
  ...props
}: FieldProps) {
  const generatedId = useId()
  const id = controlId ?? generatedId
  const descriptionId = `${id}-description`
  const errorId = `${id}-error`

  return (
    <FieldContext.Provider
      value={{
        id,
        descriptionId,
        errorId,
        invalid,
        disabled,
        required,
      }}
    >
      <div
        data-slot="field"
        data-invalid={invalid ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
        className={cn('group/field flex flex-col gap-1.5', className)}
        {...props}
      />
    </FieldContext.Provider>
  )
}

export type FieldLabelProps = LabelProps

export function FieldLabel({
  htmlFor,
  required,
  className,
  ...props
}: FieldLabelProps) {
  const field = useField()

  return (
    <Label
      data-slot="field-label"
      htmlFor={htmlFor ?? field?.id}
      required={required ?? field?.required}
      className={cn(
        'group-data-[invalid=true]/field:text-error',
        'group-data-[disabled=true]/field:cursor-not-allowed group-data-[disabled=true]/field:opacity-38',
        className,
      )}
      {...props}
    />
  )
}

export type FieldDescriptionProps = ComponentProps<'p'>

export function FieldDescription({
  id,
  className,
  ...props
}: FieldDescriptionProps) {
  const field = useField()

  return (
    <p
      data-slot="field-description"
      id={id ?? field?.descriptionId}
      className={cn('text-on-surface-variant text-xs leading-4', className)}
      {...props}
    />
  )
}

export type FieldErrorProps = Omit<
  ComponentProps<typeof AnimatedItem>,
  'children'
> & {
  /** Error message string or node (alternative to `children`). */
  message?: ReactNode
  children?: ReactNode
}

export function FieldError({
  id,
  message,
  children,
  className,
  ...props
}: FieldErrorProps) {
  const field = useField()
  const content = children ?? message

  return (
    <AnimatePresence initial={false}>
      {content != null && content !== '' && (
        <AnimatedItem
          id={id ?? field?.errorId}
          role="alert"
          aria-live="polite"
          data-slot="field-error"
          className={cn('text-error text-xs leading-4', className)}
          {...props}
        >
          {content}
        </AnimatedItem>
      )}
    </AnimatePresence>
  )
}

export const fieldControlVariants = cva('flex min-h-10 gap-3', {
  variants: {
    align: {
      center: 'items-center',
      start: 'items-start pt-2',
    },
  },
  defaultVariants: {
    align: 'center',
  },
})

export type FieldControlProps = ComponentProps<'div'> &
  VariantProps<typeof fieldControlVariants>

export function FieldControl({
  align = 'center',
  className,
  ...props
}: FieldControlProps) {
  return (
    <div
      data-slot="field-control"
      className={cn(fieldControlVariants({ align }), className)}
      {...props}
    />
  )
}
