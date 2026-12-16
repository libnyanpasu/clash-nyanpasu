import { ItemSwitch } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { reportSettingFailure } from '@/utils/setting-failure'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashSetting } from '@nyanpasu/query'

export default function ExpandIncludeAllSwitch() {
  const { value, upsert } = useClashSetting('expand_include_all')

  const handleChange = useLockFn(async (input: boolean) => {
    try {
      await upsert(input)
    } catch (error) {
      reportSettingFailure(error)
    }
  })

  return (
    <ItemSwitch
      data-slot="expand-include-all-switch"
      title={m.settings_clash_settings_expand_include_all_label()}
      description={m.settings_clash_settings_expand_include_all_description()}
      checked={value !== false}
      onCheckedChange={handleChange}
    />
  )
}
