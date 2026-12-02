import { useEffect, useState, type ComponentProps } from 'react'
import {
  CodeBlock,
  CodeBlockContent,
  type CodeBlockProps,
} from '@nyanpasu/ui/code-block'
import { CopyButton } from '@nyanpasu/ui/copy-button'

type HighlightedLanguage = 'json' | 'bash' | 'markdown'

function HighlightedMarkup({ html }: { html: string }) {
  return <code dangerouslySetInnerHTML={{ __html: html }} />
}

export interface HighlightedCodeProps extends Omit<
  CodeBlockProps,
  'children' | 'header' | 'copyValue' | 'copyLabel' | 'copiedLabel'
> {
  code: string
  lang: HighlightedLanguage
  markdownLang?: string
  copyValue?: string
  copyLabel?: string
  copiedLabel?: string
  onCopy?: () => Promise<void> | void
  onCopyError?: (error: unknown) => void
  contentProps?: Omit<ComponentProps<typeof CodeBlockContent>, 'children'>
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
  const [highlighted, setHighlighted] = useState<{
    code: string
    html: string
  }>()
  useEffect(() => {
    let cancelled = false

    const highlightCode = async () => {
      const shiki = await import('@/utils/shiki')

      switch (lang) {
        case 'json':
          return shiki.highlightJson(code)
        case 'bash':
          return shiki.highlightShell(code)
        case 'markdown':
          return shiki.highlightMarkdownCode(code, markdownLang ?? 'markdown')
      }
    }

    highlightCode()
      .then((html) => {
        if (!cancelled && html) {
          setHighlighted({ code, html })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHighlighted(undefined)
        }
      })

    return () => {
      cancelled = true
    }
  }, [code, lang, markdownLang])

  const isHighlighted = highlighted?.code === code

  return (
    <CodeBlock
      copyValue={onCopy == null ? copyValue : undefined}
      copyLabel={copyLabel}
      copiedLabel={copiedLabel}
      {...props}
    >
      <CodeBlockContent {...contentProps}>
        {isHighlighted ? (
          <HighlightedMarkup html={highlighted.html} />
        ) : (
          <code>{code}</code>
        )}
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
