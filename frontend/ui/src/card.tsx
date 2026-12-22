import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import { createContext, HTMLAttributes, useContext } from 'react'
import { cn } from '@nyanpasu/utils'

export const cardVariants = cva(
  'rounded-extra-large text-on-surface overflow-hidden',
  {
    variants: {
      variant: {
        basic: ['bg-surface-container-lowest dark:bg-surface-container'],
        raised: ['bg-surface-container-high'],
        outline: ['bg-surface', 'border border-outline-variant'],
      },
    },
    defaultVariants: {
      variant: 'basic',
    },
  },
)

export type CardVariantsProps = VariantProps<typeof cardVariants>

// The `:where()` selectors have no specificity, so a caller's padding wins.
export const cardContentVariants = cva([
  'flex flex-col gap-4 px-4',
  '[:where(&)]:py-2',
  '[:where(&:first-child)]:pt-4',
  '[:where(&:last-child)]:pb-4',
])

export type CardContentVariantsProps = VariantProps<typeof cardContentVariants>

export const cardHeaderVariants = cva(
  ['flex items-center gap-4 text-xl', 'p-4 pb-2'],
  {
    variants: {
      variant: {
        basic: 'border-outline-variant',
        raised: 'border-outline-variant',
        outline: 'border-outline-variant',
      },
      divider: {
        true: 'border-b',
        false: '',
      },
    },
    defaultVariants: {
      divider: false,
      variant: 'basic',
    },
  },
)

export type CardHeaderVariantsProps = VariantProps<typeof cardHeaderVariants>

export const cardFooterVariants = cva(
  ['flex flex-row-reverse items-center gap-2', 'p-2'],
  {
    variants: {
      variant: {
        basic: 'border-outline-variant',
        raised: 'border-outline-variant',
        outline: 'border-outline-variant',
      },
      divider: {
        true: 'border-t',
        false: '',
      },
    },
    defaultVariants: {
      divider: false,
      variant: 'basic',
    },
  },
)

export type CardFooterVariantsProps = VariantProps<typeof cardFooterVariants>

type CardContextType = {
  variant: CardVariantsProps['variant']
  divider: CardHeaderVariantsProps['divider'] &
    CardFooterVariantsProps['divider']
}

const CardContext = createContext<CardContextType | null>(null)

const useCardContext = () => {
  const context = useContext(CardContext)

  if (!context) {
    throw new Error('useCardContext must be used within a CardProvider')
  }

  return context
}

export interface CardProps
  extends
    HTMLAttributes<HTMLDivElement>,
    CardVariantsProps,
    Partial<CardContextType> {
  asChild?: boolean
}

export const Card = ({
  variant,
  divider,
  asChild,
  className,
  ...props
}: CardProps) => {
  const Comp = asChild ? Slot.Root : 'div'

  return (
    <CardContext.Provider
      value={{
        variant,
        divider,
      }}
    >
      <Comp
        className={cn(
          cardVariants({
            variant,
          }),
          className,
        )}
        {...props}
      />
    </CardContext.Provider>
  )
}

export type CardContentProps = HTMLAttributes<HTMLDivElement> &
  CardContentVariantsProps & {
    asChild?: boolean
  }

export const CardContent = ({
  className,
  asChild,
  ...props
}: CardContentProps) => {
  const Comp = asChild ? Slot.Root : 'div'

  return <Comp className={cn(cardContentVariants(), className)} {...props} />
}

export type CardHeaderProps = HTMLAttributes<HTMLDivElement> &
  CardHeaderVariantsProps & {
    asChild?: boolean
  }

export const CardHeader = ({
  divider,
  variant,
  className,
  ...props
}: CardHeaderProps) => {
  const context = useCardContext()

  return (
    <div
      className={cn(
        cardHeaderVariants({
          divider: context?.divider ?? divider,
          variant: context?.variant ?? variant,
        }),
        className,
      )}
      {...props}
    />
  )
}

export interface CardFooterProps
  extends HTMLAttributes<HTMLDivElement>, CardFooterVariantsProps {}

export const CardFooter = ({
  divider,
  variant,
  className,
  ...props
}: CardFooterProps) => {
  const context = useCardContext()

  return (
    <div
      className={cn(
        cardFooterVariants({
          divider: context?.divider ?? divider,
          variant: context?.variant ?? variant,
        }),
        className,
      )}
      {...props}
    />
  )
}
