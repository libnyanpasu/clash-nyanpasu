import { useMemo } from 'react'
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { reportSettingFailure } from '@/utils/setting-failure'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashAccess, useClashConfig } from '@nyanpasu/query'

export default function AllowLanSwitch() {
  const { query } = useClashConfig()
  const { upsert } = useClashAccess()

  const value = useMemo(() => query.data?.['allow-lan'], [query.data])

  const handleAllowLan = useLockFn(async (input: boolean) => {
    try {
      await upsert.mutateAsync({
        'allow-lan': input,
      })
    } catch (error) {
      reportSettingFailure(error)
    }
  })

  return (
    <Item data-slot="allow-lan-switch-container">
      <ItemContent>
        <ItemTitle>{m.settings_clash_settings_allow_lan_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Switch
          checked={Boolean(value)}
          onCheckedChange={handleAllowLan}
          loading={upsert.isPending}
        />
      </ItemTrailing>
    </Item>
  )
}
