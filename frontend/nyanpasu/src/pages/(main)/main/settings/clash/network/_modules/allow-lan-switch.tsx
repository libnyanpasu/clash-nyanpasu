import { useMemo } from 'react'
import {
  Item,
  ItemContent,
  ItemSplitSwitch,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { RequireCapability } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { reportSettingFailure } from '@/utils/setting-failure'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashAccess, useClashConfig } from '@nyanpasu/query'
import { Link } from '@tanstack/react-router'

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
    <RequireCapability
      permission="remote:read"
      fallback={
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
      }
    >
      {/* The addresses stay reachable while off: the controller ignores allow-lan. */}
      <ItemSplitSwitch
        data-slot="allow-lan-switch-container"
        title={m.settings_clash_settings_allow_lan_label()}
        description={m.settings_clash_settings_allow_lan_addresses_button()}
        checked={Boolean(value)}
        onCheckedChange={handleAllowLan}
        loading={upsert.isPending}
        allowActionWhenUnchecked
        actionAsChild
      >
        <Link to="/main/settings/clash/network/lan-addresses" />
      </ItemSplitSwitch>
    </RequireCapability>
  )
}
