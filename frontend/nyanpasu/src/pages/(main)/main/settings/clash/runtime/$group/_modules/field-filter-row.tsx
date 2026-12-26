import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useProfile } from '@nyanpasu/query'
import { openExternal } from '../../../../_modules/open-external'

export default function FieldFilterRow({
  name,
  url,
  enabled,
  disabled,
}: {
  name: string
  url: string
  enabled: boolean
  disabled: boolean
}) {
  const { query, setValidFields } = useProfile()

  const blockTask = useBlockTask(`update-clash-field-${name}`, async () => {
    const current = query.data?.valid ?? []
    const valid = enabled
      ? current.filter((item) => item !== name)
      : [...current, name]

    await setValidFields.mutateAsync(valid)
  })

  const handleOpen = useLockFn(async () => {
    await openExternal(url)
  })

  return (
    <Item data-slot="field-filter-row" disabled={disabled}>
      <ItemContent>
        <ItemTitle className="break-all">{name}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Button
          variant="stroked"
          icon
          aria-label={m.common_open()}
          onClick={handleOpen}
        >
          <OpenInNewRounded className="size-3" />
        </Button>

        <Switch
          aria-label={name}
          checked={enabled}
          onCheckedChange={() => blockTask.execute()}
          loading={blockTask.isPending}
          disabled={disabled}
        />
      </ItemTrailing>
    </Item>
  )
}
