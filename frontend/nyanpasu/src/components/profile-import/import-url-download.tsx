import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import type { ComponentProps } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { LinearProgress } from '@nyanpasu/ui/progress'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'

// The cards stand about as tall as the ready rows, so the dialog hardly jumps.

export function ImportUrlProbing() {
  return (
    <Item
      className="min-h-60 shrink-0 flex-col items-stretch justify-start gap-4 p-4"
      data-slot="import-url-dialog-probing"
    >
      <p className="text-on-surface-variant text-sm" role="status">
        {m.profile_import_url_probing()}
      </p>

      <LinearProgress indeterminate />

      <Skeleton variant="text" className="w-2/5" />
      <Skeleton variant="text" className="w-3/5" />
      <Skeleton variant="text" className="w-1/2" />
    </Item>
  )
}

/** Why the link cannot be imported, with what may be done about it. */
export function ImportUrlProblem({
  title,
  description,
  children,
  ...props
}: Omit<ComponentProps<typeof Item>, 'title'> & {
  title: string
  description: string
}) {
  return (
    <Item className="min-h-60 shrink-0 items-start gap-3 p-4" {...props}>
      <ItemLeading className="text-error">
        <ErrorOutlineRounded />
      </ItemLeading>

      <ItemContent className="gap-1">
        <div className="flex flex-col gap-1" role="alert">
          <ItemTitle>{title}</ItemTitle>

          <ItemDescription className="wrap-break-word">
            {description}
          </ItemDescription>
        </div>

        {children}
      </ItemContent>
    </Item>
  )
}

export function ImportUrlProxyRetry({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="tonal"
      // Long labels wrap in a narrow window.
      className="mt-3 h-auto min-h-10 max-w-full self-start py-2 whitespace-normal"
      onClick={onClick}
    >
      {m.profile_import_url_retry_with_system_proxy()}
    </Button>
  )
}
