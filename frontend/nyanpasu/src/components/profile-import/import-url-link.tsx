import EditOutlineRounded from '~icons/material-symbols/edit-outline-rounded'
import LinkRounded from '~icons/material-symbols/link-rounded'
import { useState, type FormEvent } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogFooter,
  FormDialogError,
} from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { importUrlRowVariants } from './import-url-row'
import { subscriptionUrlSchema } from './subscription-url-schema'

/** The link being imported, by its host, with the way into editing it. */
export function ImportUrlLink({
  url,
  disabled,
  onEdit,
}: {
  url: string
  disabled?: boolean
  onEdit: () => void
}) {
  return (
    <Item
      // A direct child of the scrolling body must not be squashed.
      className={cn(importUrlRowVariants(), 'shrink-0')}
      data-slot="import-url-dialog-link"
    >
      <ItemLeading className="text-primary">
        <LinkRounded />
      </ItemLeading>

      <ItemContent>
        <ItemDescription className="text-xs">
          {m.profile_import_url_link_label()}
        </ItemDescription>

        <ItemTitle className="truncate" title={url}>
          {URL.canParse(url) ? new URL(url).host : url}
        </ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Button
          type="button"
          icon
          aria-label={m.profile_import_url_edit()}
          title={m.profile_import_url_edit()}
          disabled={disabled}
          onClick={onEdit}
        >
          <EditOutlineRounded className="size-5" aria-hidden />
        </Button>
      </ItemTrailing>
    </Item>
  )
}

export function ImportUrlEditor({
  url,
  onSubmit,
}: {
  url: string
  onSubmit: (url: string) => void
}) {
  const [draft, setDraft] = useState(url)
  const parsed = subscriptionUrlSchema.safeParse(draft)

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()

    if (parsed.success) {
      onSubmit(parsed.data)
    }
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      data-slot="import-url-dialog-editing"
      noValidate
      onSubmit={handleSubmit}
    >
      <DialogBody className="gap-2">
        <Input
          label={m.profile_import_url_link_label()}
          aria-label={m.profile_import_url_link_label()}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-invalid={!parsed.success}
          autoFocus
        />

        <FormDialogError message={parsed.error?.issues[0]?.message} />
      </DialogBody>

      <DialogFooter>
        <DialogClose type="button">{m.common_cancel()}</DialogClose>

        <Button type="submit" variant="flat" disabled={!parsed.success}>
          {m.profile_import_url_download()}
        </Button>
      </DialogFooter>
    </form>
  )
}
