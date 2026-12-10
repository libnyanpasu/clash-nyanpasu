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
import { TunStack } from '@nyanpasu/rpc/types'

const TUN_STACK_LABELS: Record<TunStack, string> = {
  system: 'System',
  gvisor: 'gVisor',
  mixed: 'Mixed',
  // mihomo's own stack, not the MIPS processor architecture.
  mips: 'Mips (Mihomo IP Stack)',
}

export default function TunStackSelector() {
  const features = useConfigFeatures()

  const tunStack = useClashSystemSetting('tun_stack')

  const enableTunMode = useClashSystemSetting('enable_tun_mode')

  const runtimeProfile = useRuntimeProfile()

  const stacks = features.data?.tun.stack

  const handleTunStackChange = useCallback(
    async (value: TunStack) => {
      try {
        await tunStack.upsert(value)

        if (enableTunMode.value) {
          // just to reload clash config
          await enableTunMode.upsert(true)
        }

        // need manual mutate to refetch runtime profile
        await runtimeProfile.refetch()
      } catch (error) {
        message(`Change Tun Stack failed ! \n Error: ${formatError(error)}`, {
          title: 'Error',
          kind: 'error',
          error,
        })
      }
    },
    [tunStack, enableTunMode, runtimeProfile],
  )

  // A core that does not read the stack has nothing to choose.
  if (stacks?.kind !== 'values') {
    return null
  }

  return (
    <Item data-slot="tun-stack-selector">
      <ItemContent>
        <ItemTitle>{m.settings_clash_settings_tun_stack_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={tunStack.value}
          onValueChange={(stack) => handleTunStackChange(stack as TunStack)}
        >
          <SelectTrigger
            aria-label={m.settings_clash_settings_tun_stack_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {stacks.value.map((stack) => (
              <SelectItem key={stack} value={stack}>
                {TUN_STACK_LABELS[stack]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
