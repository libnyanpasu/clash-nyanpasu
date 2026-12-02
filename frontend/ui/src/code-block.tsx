import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'
import { CopyButton } from './copy-button'

export const inlineCodeVariants = cva([
  'bg-surface-container-highest text-on-surface rounded-extra-small',
  'px-1.5 py-0.5 font-mono text-[0.875em]',
])

export type InlineCodeProps = ComponentProps<'code'>

export function InlineCode({ className, ...props }: InlineCodeProps) {
  return (
    <code
      data-slot="inline-code"
      className={cn(inlineCodeVariants(), className)}
      {...props}
    />
  )
}

export const codeBlockVariants = cva(
  [
    'rounded-large relative overflow-hidden font-mono text-xs leading-5',
    'text-on-surface',
    '[&_.shiki]:bg-transparent! [&_.shiki_span]:bg-transparent!',
  ],
  {
    variants: {
      variant: {
        tonal: 'bg-surface-container-high',
        surface: 'bg-surface-container',
        outlined: 'bg-surface-container-lowest border-outline-variant border',
      },
    },
    defaultVariants: {
      variant: 'tonal',
    },
  },
)

export type CodeBlockVariantsProps = VariantProps<typeof codeBlockVariants>

export interface CodeBlockProps
  extends ComponentProps<'div'>, CodeBlockVariantsProps {
  /** Optional header label/node rendered inside an automatic `CodeBlockHeader`. */
  header?: ReactNode
  /** Optional plain-text value copied by an automatic `CopyButton`. */
  copyValue?: string
  /** Accessible label for the copy button in its idle state. */
  copyLabel?: string
  /** Accessible label for the copy button while copied. */
  copiedLabel?: string
}

export function CodeBlock({
  variant = 'tonal',
  header,
  copyValue,
  copyLabel,
  copiedLabel,
  className,
  children,
  ...props
}: CodeBlockProps) {
  return (
    <div
      data-slot="code-block"
      data-variant={variant ?? 'tonal'}
      className={cn(codeBlockVariants({ variant }), className)}
      {...props}
    >
      {header != null && (
        <CodeBlockHeader
          copyValue={copyValue}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
        >
          {header}
        </CodeBlockHeader>
      )}

      {header == null && copyValue != null && (
        <CopyButton
          value={copyValue}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          className="absolute end-2 top-2 z-10 size-8"
        />
      )}

      {children}
    </div>
  )
}

export interface CodeBlockHeaderProps extends ComponentProps<'div'> {
  /** Optional plain-text value copied by a trailing `CopyButton`. */
  copyValue?: string
  /** Accessible label for the copy button in its idle state. */
  copyLabel?: string
  /** Accessible label for the copy button while copied. */
  copiedLabel?: string
}

export function CodeBlockHeader({
  copyValue,
  copyLabel,
  copiedLabel,
  className,
  children,
  ...props
}: CodeBlockHeaderProps) {
  return (
    <div
      data-slot="code-block-header"
      className={cn(
        'bg-surface-container-highest text-on-surface-variant',
        'border-outline-variant/40 border-b',
        'flex min-h-10 items-center justify-between gap-2 px-4 py-1.5',
        'font-sans text-xs font-medium',
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>

      {copyValue != null && (
        <CopyButton
          value={copyValue}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          className="size-8 shrink-0"
        />
      )}
    </div>
  )
}

export type CodeBlockContentProps = ComponentProps<'pre'>

export function CodeBlockContent({
  className,
  children,
  ...props
}: CodeBlockContentProps) {
  return (
    <pre
      data-slot="code-block-content"
      className={cn(
        'm-0 overflow-x-auto p-4 font-mono text-xs leading-5',
        className,
      )}
      {...props}
    >
      {typeof children === 'string' ? <code>{children}</code> : children}
    </pre>
  )
}
