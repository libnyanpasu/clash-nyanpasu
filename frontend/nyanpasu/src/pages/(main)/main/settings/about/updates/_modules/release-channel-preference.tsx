import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogAnchor,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  useAlertDialog,
} from '@nyanpasu/ui/alert-dialog'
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
  return (
    <AlertDialog>
      <ReleaseChannelRow />
    </AlertDialog>
  )
}

function ReleaseChannelRow() {
  const { query, mutation } = useReleaseChannel()
  const { currentVersion, snapshot, hasNewVersion, isBusy } =
    useNyanpasuUpdate()
  const { setOpen } = useAlertDialog()
  // Kept while the dialog closes, so its text does not change on the way out.
  const [exitChannel, setExitChannel] = useState<ReleaseChannel>('beta')

  const releaseChannel = query.data?.current
  const installedChannel = query.data?.installed
  const isNightlyBuild = installedChannel === 'nightly'
  // A nightly build leaves by installing a release, which the updater cannot do
  // for every install. The menu still opens, so the channels can be read.
  const isChannelLocked = isNightlyBuild && snapshot?.supported !== true
  const nightlyVersion = currentVersion.split('-')[0]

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
  const notice = (() => {
    if (!releaseChannel) return
    if (!isNightlyBuild) return notices[releaseChannel]
    if (isChannelLocked) {
      return snapshot && m.release_channel_nightly_source_notice()
    }
    if (releaseChannel === 'nightly') {
      return m.release_channel_nightly_exit_hint()
    }
    // Nightlies are versioned `X.Y.Z-alpha+<commit>`, so any other offer is the
    // awaited release.
    if (hasNewVersion && !snapshot?.release?.version.includes('-alpha')) {
      return m.release_channel_nightly_leaving_notice()
    }
    return m.release_channel_nightly_waiting_notice({
      channel: options[releaseChannel].label,
      version: nightlyVersion,
    })
  })()

  const saveChannel = useLockFn(async (channel: ReleaseChannel) => {
    try {
      await mutation.mutateAsync(channel)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  const handleChange = (channel: ReleaseChannel) => {
    // Leaving Nightly is confirmed once; changing where to is not.
    if (
      isNightlyBuild &&
      releaseChannel === 'nightly' &&
      channel !== 'nightly'
    ) {
      setExitChannel(channel)
      setOpen(true)
      return
    }

    saveChannel(channel)
  }

  const exitLabel = options[exitChannel].label

  return (
    <>
      <ItemGroup data-slot="about-release-channel-preference">
        <Item>
          <ItemContent>
            <ItemTitle>{m.settings_about_channel_title()}</ItemTitle>

            {notice ? <ItemDescription>{notice}</ItemDescription> : null}
          </ItemContent>

          <ItemTrailing>
            <AlertDialogAnchor>
              <Select
                variant="chip"
                value={releaseChannel}
                disabled={!releaseChannel || isBusy || mutation.isPending}
                onValueChange={(channel) =>
                  handleChange(channel as ReleaseChannel)
                }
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
            </AlertDialogAnchor>
          </ItemTrailing>
        </Item>
      </ItemGroup>

      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m.release_channel_exit_title({ channel: exitLabel })}
          </AlertDialogTitle>

          <AlertDialogDescription asChild>
            <ul
              className="flex list-disc flex-col gap-2 ps-5"
              data-slot="about-release-channel-exit-steps"
            >
              <li>
                {m.release_channel_exit_unchanged({ version: currentVersion })}
              </li>
              <li>
                {m.release_channel_exit_waiting({
                  channel: exitLabel,
                  version: nightlyVersion,
                })}
              </li>
              <li>{m.release_channel_exit_leaving({ channel: exitLabel })}</li>
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

          <AlertDialogAction onClick={() => saveChannel(exitChannel)}>
            {m.release_channel_exit_confirm({ channel: exitLabel })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </>
  )
}
