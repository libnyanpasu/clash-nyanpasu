import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Collapsible as CollapsiblePrimitive } from 'radix-ui'
import { createContext, useContext, type ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { M3E_MOTION } from './m3e-motion'

const CollapsibleContext = createContext<{ open: boolean }>({ open: false })

export type CollapsibleProps = ComponentProps<typeof CollapsiblePrimitive.Root>

export function Collapsible({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  className,
  ...props
}: CollapsibleProps) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  return (
    <CollapsibleContext.Provider value={{ open }}>
      <CollapsiblePrimitive.Root
        data-slot="collapsible"
        open={open}
        onOpenChange={setOpen}
        className={cn('flex flex-col', className)}
        {...props}
      />
    </CollapsibleContext.Provider>
  )
}

export type CollapsibleTriggerProps = ComponentProps<
  typeof CollapsiblePrimitive.Trigger
>

export function CollapsibleTrigger({
  asChild,
  className,
  ...props
}: CollapsibleTriggerProps) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      asChild={asChild}
      className={cn(
        !asChild && [
          'inline-flex cursor-pointer items-center justify-between gap-2 select-none',
          'rounded-large px-3 py-2 transition-colors motion-reduce:transition-none',
          'hover:bg-on-surface/8',
          'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:-outline-offset-2',
          'disabled:cursor-not-allowed disabled:opacity-38',
        ],
        className,
      )}
      {...props}
    />
  )
}

export type CollapsibleContentProps = Omit<
  ComponentProps<typeof CollapsiblePrimitive.Content>,
  'forceMount' | 'asChild'
>

export function CollapsibleContent({
  className,
  children,
  ...props
}: CollapsibleContentProps) {
  const { open } = useContext(CollapsibleContext)
  const reducedMotion = useReducedMotion()

  const transition = reducedMotion
    ? M3E_MOTION.instant
    : {
        height: M3E_MOTION.standard.defaultSpatial,
        opacity: M3E_MOTION.standard.fastEffects,
      }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <CollapsiblePrimitive.Content forceMount asChild {...props}>
          <motion.div
            data-slot="collapsible-content"
            className="overflow-hidden"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={transition}
          >
            <div className={className}>{children}</div>
          </motion.div>
        </CollapsiblePrimitive.Content>
      )}
    </AnimatePresence>
  )
}
