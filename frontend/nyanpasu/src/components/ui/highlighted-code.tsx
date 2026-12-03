import type { ComponentProps } from 'react'
import {
  CodeBlock,
  CodeBlockContent,
  type CodeBlockProps,
} from '@nyanpasu/ui/code-block'
import { CopyButton } from '@nyanpasu/ui/copy-button'

type HighlightedLanguage = 'json' | 'bash' | 'markdown'

export interface HighlightedCodeProps extends Omit<
  CodeBlockProps,
  | 'children'
  | 'header'
  | 'copyValue'
  | 'copyLabel'
  | 'copiedLabel'
  | 'language'
  | 'code'
> {
  code: string
  lang: HighlightedLanguage
  markdownLang?: string
  copyValue?: string
  copyLabel?: string
  copiedLabel?: string
  onCopy?: () => Promise<void> | void
  onCopyError?: (error: unknown) => void
  contentProps?: Omit<
    ComponentProps<typeof CodeBlockContent>,
    'children' | 'language'
  >
}

export function HighlightedCode({
  code,
  lang,
  markdownLang = lang === 'markdown' ? 'markdown' : undefined,
  copyValue,
  copyLabel,
  copiedLabel,
  onCopy,
  onCopyError,
  contentProps,
  ...props
}: HighlightedCodeProps) {
  const resolvedLanguage =
    lang === 'markdown' ? markdownLang : lang === 'bash' ? 'shell' : lang

  return (
    <CodeBlock
      copyValue={onCopy == null ? copyValue : undefined}
      copyLabel={copyLabel}
      copiedLabel={copiedLabel}
      {...props}
    >
      <CodeBlockContent language={resolvedLanguage} {...contentProps}>
        {code}
      </CodeBlockContent>

      {onCopy != null ? (
        <CopyButton
          variant="basic"
          onCopy={onCopy}
          onCopyError={onCopyError}
          copyLabel={copyLabel}
          copiedLabel={copiedLabel}
          className="absolute end-2 top-2 z-10 size-8"
        />
      ) : null}
    </CodeBlock>
  )
}
