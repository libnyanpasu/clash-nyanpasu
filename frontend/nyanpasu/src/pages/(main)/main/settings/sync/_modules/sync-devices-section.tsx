import ComputerRounded from '~icons/material-symbols/computer-rounded'
import { useState } from 'react'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemLeading,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatError } from '@/utils'
import { formatRelativeTime } from '@/utils/date'
import { useSync } from '@nyanpasu/query'
import type { SyncDevice } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'

function SyncDeviceItem({ device, now }: { device: SyncDevice; now: number }) {
  return (
    <Item
      data-slot="sync-device-item"
      data-this-device={device.this_device || undefined}
    >
      <ItemLeading variant="tonal">
        <ComputerRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle className="flex min-w-0 items-center gap-2">
          <span className="truncate">{device.name}</span>

          {device.this_device && (
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-xs leading-4 font-medium',
                'bg-secondary-container text-on-secondary-container',
              )}
            >
              {m.settings_sync_device_this()}
            </span>
          )}
        </ItemTitle>

        <ItemDescription>
          {m.settings_sync_device_description({
            time: formatRelativeTime(device.last_commit_at, now, getLocale()),
            generation: device.generation,
          })}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}

function SyncDeviceMessage({ text, error }: { text: string; error?: boolean }) {
  return (
    <Item>
      <ItemContent>
        <ItemDescription
          role={error ? 'alert' : undefined}
          className={error ? 'text-error' : undefined}
        >
          {text}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}

/** The devices that committed to the vault, newest first. */
export default function SyncDevicesSection() {
  const { devices } = useSync()
  const [now] = useState(() => Date.now())

  return (
    <ItemSection data-slot="sync-devices-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_devices_label()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        {devices.data?.map((device) => (
          <SyncDeviceItem key={device.id} device={device} now={now} />
        ))}

        {devices.data?.length === 0 && (
          <SyncDeviceMessage text={m.settings_sync_devices_empty()} />
        )}

        {devices.isError && (
          <SyncDeviceMessage
            error
            text={m.settings_sync_devices_failed({
              error: formatError(devices.error),
            })}
          />
        )}
      </ItemGroup>
    </ItemSection>
  )
}
