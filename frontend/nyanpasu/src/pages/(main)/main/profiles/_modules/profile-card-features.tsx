import CloudDownloadRounded from '~icons/material-symbols/cloud-download-rounded'
import FolderCodeRounded from '~icons/material-symbols/folder-code-rounded'
import LayersOutlineRounded from '~icons/material-symbols/layers-outline-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { useId, useState, type ComponentProps, type ReactNode } from 'react'
import { Badge, type BadgeProps } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@nyanpasu/ui/hover-card'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  compositionMembersOf,
  getProfileSource,
  getRemoteSource,
  isConfigItem,
  scopedTransformsOf,
  useSyncDeviceName,
} from '@nyanpasu/query'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { transformLabelOf } from './utils'

export const ProfileCardChip = ({
  variant = 'neutral',
  size = 'md',
  className,
  ...props
}: BadgeProps) => (
  <Badge
    variant={variant}
    size={size}
    className={cn('gap-1', className)}
    {...props}
  />
)

export const sourceLabelOf = (profile: ProfileItem_Serialize) => {
  const source = getProfileSource(profile)

  if (!source) return m.profile_kind_composition()
  if (source.type === 'remote') return m.profile_source_remote()

  if (source.binding.type === 'external' && !source.binding.target) {
    return m.profile_external_inactive({
      owner: m.profile_source_external(),
    })
  }

  return source.binding.type === 'external'
    ? m.profile_source_external()
    : m.profile_source_local()
}

function InactiveSourceLabel({ machineId }: { machineId: string }) {
  const owner = useSyncDeviceName(machineId)
  return m.profile_external_inactive({
    owner: owner || m.profile_source_external(),
  })
}

const compositionSourceCountOf = (profile: ProfileItem_Serialize) =>
  isConfigItem(profile) && profile.config.type === 'composition'
    ? new Set([
        ...(profile.config.base ? [profile.config.base] : []),
        ...compositionMembersOf(profile).map((member) => member.profile),
      ]).size
    : 0

const updateIntervalLabel = (minutes: number) => {
  if (minutes % 1440 === 0) return `${minutes / 1440}d`
  if (minutes % 60 === 0) return `${minutes / 60}h`

  return `${minutes}min`
}

/** Calm muted kind subtitle for inactive config cards. */
export function ProfileCardSourceLine({
  profile,
  className,
  ...props
}: ComponentProps<'p'> & {
  profile: ProfileItem_Serialize
}) {
  const source = getProfileSource(profile)
  const desktop = useMatchesPlatform('desktop')
  const inactiveOwner =
    desktop &&
    source?.type === 'local' &&
    source.binding.type === 'external' &&
    !source.binding.target &&
    source.binding.machine_id
  const sourceCount = compositionSourceCountOf(profile)

  return (
    <p
      data-slot="profile-card-kind"
      className={cn(
        'text-on-surface-variant truncate text-[13px] leading-5',
        className,
      )}
      {...props}
    >
      {inactiveOwner ? (
        <InactiveSourceLabel machineId={inactiveOwner} />
      ) : (
        sourceLabelOf(profile)
      )}
      {sourceCount > 0 && (
        <> · {m.profile_card_source_count({ count: sourceCount })}</>
      )}
    </p>
  )
}

export default function ProfileCardFeatures({
  profile,
  profiles,
  isGlobal,
  compact = false,
  leading,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  isGlobal: boolean
  compact?: boolean
  /** Chips that come before the source chip, such as the status chip. */
  leading?: ReactNode
}) {
  const remote = getRemoteSource(profile)
  const source = getProfileSource(profile)
  const desktop = useMatchesPlatform('desktop')
  const inactiveOwner =
    desktop &&
    source?.type === 'local' &&
    source.binding.type === 'external' &&
    !source.binding.target &&
    source.binding.machine_id
  const transforms = scopedTransformsOf(profile)
  const transformLabel = transformLabelOf(profile)
  const transformDetailsId = useId()
  const [transformsOpen, setTransformsOpen] = useState(false)
  const transformSummary = transforms
    .map((uid, index) => {
      const transform = profiles.find((item) => item.uid === uid)
      return transform
        ? `${index + 1}. ${transform.name} (${transformLabelOf(transform)})`
        : `${index + 1}. ${uid}`
    })
    .join(', ')
  const sourceCount = compositionSourceCountOf(profile)

  return (
    <div
      className="relative z-10 flex flex-wrap items-center gap-1.5"
      data-slot="profile-card-type"
    >
      {leading}

      <ProfileCardChip>
        {source &&
          (source.type === 'remote' ? (
            <CloudDownloadRounded className="size-3.5" aria-hidden />
          ) : (
            <FolderCodeRounded className="size-3.5" aria-hidden />
          ))}
        {inactiveOwner ? (
          <InactiveSourceLabel machineId={inactiveOwner} />
        ) : (
          sourceLabelOf(profile)
        )}
      </ProfileCardChip>

      {!compact && remote && remote.option.update_interval_minutes > 0 && (
        <ProfileCardChip
          title={m.profile_card_auto_update_hint({
            minutes: remote.option.update_interval_minutes,
          })}
        >
          <RefreshRounded className="size-3.5" aria-hidden />
          {m.profile_card_auto_update({
            interval: updateIntervalLabel(
              remote.option.update_interval_minutes,
            ),
          })}
        </ProfileCardChip>
      )}

      {sourceCount > 0 && (
        <ProfileCardChip>
          {m.profile_card_source_count({ count: sourceCount })}
        </ProfileCardChip>
      )}

      {!compact && transforms.length > 0 && (
        <>
          <HoverCard open={transformsOpen} onOpenChange={setTransformsOpen}>
            <HoverCardTrigger asChild>
              <Button
                type="button"
                variant="basic"
                aria-expanded={transformsOpen}
                aria-describedby={transformDetailsId}
                onClick={() => setTransformsOpen((prev) => !prev)}
                className={cn(
                  'bg-surface-container-highest text-on-surface-variant',
                  'inline-flex h-6 min-w-0 items-center gap-1 rounded-full px-2.5 text-xs leading-4 font-medium',
                  'hover:bg-on-surface/12',
                )}
              >
                <LayersOutlineRounded className="size-3.5" aria-hidden />
                {m.profile_card_transform_count({ count: transforms.length })}
              </Button>
            </HoverCardTrigger>
            <HoverCardContent
              side="bottom"
              align="start"
              className="bg-surface text-on-surface rounded-large w-72 max-w-[calc(100vw-2rem)] p-4 text-sm"
            >
              <p className="mb-3 text-sm font-medium">
                {m.profile_card_scoped_transforms_title()}
              </p>
              <ol
                className="max-h-64 space-y-2 overflow-y-auto"
                data-slot="profile-card-transform-details"
              >
                {transforms.map((uid, index) => {
                  const transform = profiles.find((item) => item.uid === uid)

                  return (
                    <li
                      key={`${uid}-${index}`}
                      className="flex items-start gap-2 text-sm"
                    >
                      <span className="text-on-surface-variant tabular-nums">
                        {index + 1}.
                      </span>
                      <div className="min-w-0">
                        <p className="break-words">{transform?.name ?? uid}</p>
                        {transform && (
                          <p className="text-on-surface-variant text-xs">
                            {transformLabelOf(transform)}
                          </p>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </HoverCardContent>
          </HoverCard>

          <span id={transformDetailsId} className="sr-only">
            {transformSummary}
          </span>
        </>
      )}

      {transformLabel && <ProfileCardChip>{transformLabel}</ProfileCardChip>}
      {isGlobal && (
        <ProfileCardChip>{m.profile_global_label()}</ProfileCardChip>
      )}
    </div>
  )
}
