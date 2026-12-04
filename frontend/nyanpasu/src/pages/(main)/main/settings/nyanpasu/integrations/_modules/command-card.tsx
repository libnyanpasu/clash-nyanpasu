import type { ReactNode } from 'react'
import { CodeBlock, CodeBlockContent } from '@nyanpasu/ui/code-block'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { message } from '@/utils/notification'

/** Copies a command and confirms it with `copiedMessage`, or reports why it could not. */
export function CommandCopyButton({
  command,
  copiedMessage,
}: {
  command: string
  copiedMessage: string
}) {
  return (
    <CopyButton
      variant="tonal"
      copyLabel={m.common_copy()}
      onCopy={async () => {
        await writeClipboardText(command)

        message(copiedMessage, { title: 'Success', kind: 'info' })
      }}
      onCopyError={(error) => {
        message(formatError(error), { title: 'Error', kind: 'error', error })
      }}
    >
      {m.common_copy()}
    </CopyButton>
  )
}

/**
 * Text the user runs or pastes somewhere else: what it is for, then the text and a button that
 * copies it. `children` are notes shown between the description and the text.
 */
export default function CommandCard({
  title,
  description,
  command,
  copiedMessage,
  children,
  'data-slot': slot,
}: {
  title: string
  description?: string
  command: string
  copiedMessage: string
  children?: ReactNode
  'data-slot': string
}) {
  return (
    <Item data-slot={slot}>
      <ItemContent className="gap-3">
        <div className="flex flex-col gap-0.5">
          <ItemTitle>{title}</ItemTitle>

          {description != null && (
            <ItemDescription>{description}</ItemDescription>
          )}

          {children}
        </div>

        <CodeBlock className="select-text">
          {/* Long paths and prompts wrap; the copied text keeps its own line breaks. */}
          <CodeBlockContent
            data-slot="command-card-code"
            className="wrap-anywhere whitespace-pre-wrap"
          >
            {command}
          </CodeBlockContent>
        </CodeBlock>

        <div className="flex justify-end">
          <CommandCopyButton command={command} copiedMessage={copiedMessage} />
        </div>
      </ItemContent>
    </Item>
  )
}
