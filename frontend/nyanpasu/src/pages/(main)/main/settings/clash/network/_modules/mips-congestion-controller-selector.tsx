import { useCallback } from 'react'
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import {
  useClashSystemSetting,
  useConfigFeatures,
  useRuntimeProfile,
} from '@nyanpasu/query'
import { TunCongestionController } from '@nyanpasu/rpc/types'

const CONGESTION_CONTROLLER_LABELS: Record<TunCongestionController, string> = {
  cubic: 'CUBIC',
  reno: 'Reno',
  bbr: 'BBR',
  bbr3: 'BBRv3',
}

// A select value is a string, so the core's own default needs one of its own.
const CORE_DEFAULT = 'core-default'

/** The TCP congestion controller of the mips stack, shown while it is selected. */
export default function MipsCongestionControllerSelector() {
  const features = useConfigFeatures()

  const tunStack = useClashSystemSetting('tun_stack')

  const tunMips = useClashSystemSetting('tun_mips')

  const runtimeProfile = useRuntimeProfile()

  const controllers = features.data?.tun.congestion_controller

  const current = tunMips.value?.congestion_controller ?? null

  const handleChange = useCallback(
    async (value: TunCongestionController | null) => {
      try {
        // `null` hands the controller back to the core's default.
        await tunMips.upsert({ congestion_controller: value })

        await runtimeProfile.refetch()
      } catch (error) {
        message(formatError(error), { title: 'Error', kind: 'error', error })
      }
    },
    [tunMips, runtimeProfile],
  )

  if (tunStack.value !== 'mips' || controllers?.kind !== 'values') {
    return null
  }

  return (
    <Item data-slot="mips-congestion-controller-selector">
      <ItemContent>
        <ItemTitle>
          {m.settings_clash_settings_tun_congestion_controller_label()}
        </ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current ?? CORE_DEFAULT}
          onValueChange={(value) =>
            handleChange(
              value === CORE_DEFAULT
                ? null
                : (value as TunCongestionController),
            )
          }
        >
          <SelectTrigger
            aria-label={m.settings_clash_settings_tun_congestion_controller_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            <SelectItem value={CORE_DEFAULT}>
              {m.settings_clash_settings_tun_congestion_controller_core_default()}
            </SelectItem>

            {controllers.value.map((controller) => (
              <SelectItem key={controller} value={controller}>
                {CONGESTION_CONTROLLER_LABELS[controller]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
