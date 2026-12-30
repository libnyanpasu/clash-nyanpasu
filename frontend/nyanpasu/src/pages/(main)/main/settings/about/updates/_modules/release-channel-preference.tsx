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
import { cn } from '@nyanpasu/utils'

export default function ReleaseChannelPreference() {
  const { query, mutation } = useReleaseChannel()
  const { isBusy } = useNyanpasuUpdate()
  const releaseChannel = query.data?.current
  const installedChannel = query.data?.installed
  // A nightly build cannot leave its channel. The menu still opens, so the
  // other channels can be read.
  const isChannelLocked = installedChannel === 'nightly'

  const options: Record<ReleaseChannel, { label: string; summary: string }> = {
    stable: {
      label: m.release_channel_stable(),
      summary: m.release_channel_stable_summary(),
    },
    beta: {
      label: m.release_channel_beta(),
      summary: m.release_channel_beta_summary(),
    },
    nightly: {
      label: m.release_channel_nightly(),
      summary: m.release_channel_nightly_summary(),
    },
  }
  const notices: Record<ReleaseChannel, string | undefined> = {
    // Only a beta build is kept when its user switches to Stable.
    stable:
      installedChannel === 'beta'
        ? m.release_channel_stable_notice()
        : undefined,
    beta: m.release_channel_beta_notice(),
    nightly: m.release_channel_nightly_notice(),
  }
  const notice = releaseChannel && notices[releaseChannel]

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

          {notice ? <ItemDescription>{notice}</ItemDescription> : null}
        </ItemContent>

        <ItemTrailing>
          <Select
            variant="chip"
            value={releaseChannel}
            disabled={!releaseChannel || isBusy || mutation.isPending}
            onValueChange={(channel) => handleChange(channel as ReleaseChannel)}
          >
            <SelectTrigger aria-label={m.release_channel_label()}>
              <SelectValue>
                {releaseChannel && options[releaseChannel].label}
              </SelectValue>
            </SelectTrigger>

            <SelectContent className="w-66">
              {(Object.keys(options) as ReleaseChannel[]).map((channel) => (
                <SelectItem
                  key={channel}
                  value={channel}
                  // Keeps the text in line with the checked item's.
                  className="data-[state=unchecked]:ps-10"
                  disabled={isChannelLocked && channel !== 'nightly'}
                >
                  <span className="flex flex-col gap-0.5">
                    <span>{options[channel].label}</span>
                    <span
                      className={cn(
                        'text-on-surface-variant text-xs',
                        'in-data-[state=checked]:text-on-primary-container',
                      )}
                      data-slot="about-release-channel-summary"
                    >
                      {options[channel].summary}
                    </span>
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
