import CheckRounded from '~icons/material-symbols/check-rounded'
import { useId } from 'react'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@nyanpasu/ui/button-group'
import {
  Item,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useReleaseChannel } from '@nyanpasu/query'
import { type ReleaseChannel } from '@nyanpasu/rpc/types'

const CHANNELS: ReleaseChannel[] = ['stable', 'beta', 'nightly']

export default function ReleaseChannelPreference() {
  const headingId = useId()
  const { query, mutation } = useReleaseChannel()
  const { isBusy } = useNyanpasuUpdate()

  const releaseChannel = query.data?.current
  const isChannelLocked = query.data?.installed === 'nightly'
  const labels: Record<ReleaseChannel, string> = {
    stable: m.release_channel_stable(),
    beta: m.release_channel_beta(),
    nightly: m.release_channel_nightly(),
  }
  const notices: Partial<Record<ReleaseChannel, string>> = {
    stable: m.release_channel_stable_notice(),
    nightly: m.release_channel_nightly_notice(),
  }
  const notice = isChannelLocked
    ? notices.nightly
    : releaseChannel && notices[releaseChannel]

  const handleChange = useLockFn(async (channel: ReleaseChannel) => {
    try {
      await mutation.mutateAsync(channel)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="about-release-channel-preference"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.settings_about_channel_title()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <Item className="flex-col items-stretch gap-3">
          <ConnectedButtonGroup
            type="single"
            size="md"
            className="w-full"
            aria-label={m.release_channel_label()}
            value={releaseChannel ?? ''}
            disabled={
              !releaseChannel || isChannelLocked || isBusy || mutation.isPending
            }
            onValueChange={(value) => {
              // A single toggle group reports '' when the selected item is
              // pressed again; the channel must stay selected.
              if (value && value !== releaseChannel) {
                handleChange(value as ReleaseChannel)
              }
            }}
          >
            {CHANNELS.map((channel) => (
              <ConnectedButtonGroupItem
                key={channel}
                value={channel}
                className="flex-1"
              >
                {releaseChannel === channel && (
                  <CheckRounded className="size-5" aria-hidden />
                )}
                {labels[channel]}
              </ConnectedButtonGroupItem>
            ))}
          </ConnectedButtonGroup>

          {notice && (
            <p className="text-on-surface-variant text-sm">{notice}</p>
          )}
        </Item>
      </ItemGroup>
    </ItemSection>
  )
}
