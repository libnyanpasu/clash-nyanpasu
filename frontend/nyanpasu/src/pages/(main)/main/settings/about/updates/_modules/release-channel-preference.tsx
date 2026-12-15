import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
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
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useReleaseChannel } from '@nyanpasu/query'
import { type ReleaseChannel } from '@nyanpasu/rpc/types'

export default function ReleaseChannelPreference() {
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
  const handleChange = useLockFn(async (channel: ReleaseChannel) => {
    try {
      await mutation.mutateAsync(channel)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <ItemGroup data-slot="about-release-channel-preference">
      <Item>
        <ItemContent>
          <ItemTitle>{m.settings_about_channel_title()}</ItemTitle>

          {isChannelLocked ? (
            <ItemDescription>{notices.nightly}</ItemDescription>
          ) : null}
        </ItemContent>

        <ItemTrailing>
          <Select
            variant="chip"
            value={releaseChannel}
            disabled={
              !releaseChannel || isChannelLocked || isBusy || mutation.isPending
            }
            onValueChange={(channel) => handleChange(channel as ReleaseChannel)}
          >
            <SelectTrigger aria-label={m.release_channel_label()}>
              <SelectValue>
                {releaseChannel && labels[releaseChannel]}
              </SelectValue>
            </SelectTrigger>

            <SelectContent>
              {(Object.keys(labels) as ReleaseChannel[]).map((channel) => (
                <SelectItem key={channel} value={channel}>
                  <span className="flex flex-col gap-0.5">
                    <span>{labels[channel]}</span>
                    {notices[channel] && (
                      <span className="text-on-surface-variant text-xs">
                        {notices[channel]}
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ItemTrailing>
      </Item>
    </ItemGroup>
  )
}
