import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { AnimatePresence } from 'motion/react'
import type { ReactNode } from 'react'
import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import { AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Button } from '@nyanpasu/ui/button'
import { LinearProgress } from '@nyanpasu/ui/progress'
import { SharedTooltipTrigger } from '@nyanpasu/ui/shared-tooltip'
import {
  calculateSubscriptionQuota,
  subscriptionExpiryTimestamp,
  type SubscriptionQuota,
} from '@/components/widgets/dashboard-daily-utils'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatDate, formatRelativeTime } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import {
  compositionMembersOf,
  getRemoteSource,
  isConfigItem,
  useTrafficReport,
} from '@nyanpasu/query'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import ProfileCardAction from './profile-card-action'
import ProfileCardContentSummary from './profile-card-content-summary'
import { ProfileLiveRate } from './profile-card-status'
import { useProfileUpdate } from './use-profile-update'

export function ProfileCardUpdate({
  profile,
  disabled,
  className,
}: {
  profile: ProfileItem_Serialize
  disabled: boolean
  className?: string
}) {
  const { handleRefresh, isUpdating } = useProfileUpdate(profile)

  return (
    <ProfileCardAction label={m.profile_subscription_update()}>
      <Button
        icon
        size="sm"
        className={cn('text-on-surface-variant size-10 shrink-0', className)}
        disabled={disabled}
        loading={isUpdating}
        aria-label={m.profile_subscription_update()}
        onClick={handleRefresh}
      >
        <RefreshRounded className="size-5" aria-hidden />
      </Button>
    </ProfileCardAction>
  )
}

function ProfileCardMetaRow({
  meta,
  errorText,
  showLiveRate,
}: {
  meta: ReactNode
  errorText?: string | null
  /** Undefined omits the live rate subscriber (inactive cards); boolean fades visibility on active cards. */
  showLiveRate?: boolean
}) {
  const hasLeft = Boolean(meta || errorText)

  if (!hasLeft && showLiveRate === undefined) {
    return null
  }

  return (
    <div
      data-slot="profile-card-meta-row"
      className="text-on-surface-variant flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 pt-2 text-xs leading-4.5"
    >
      {hasLeft ? (
        <div className="max-w-full min-w-0">
          <ActionSwap
            contentKey={errorText ? `error:${errorText}` : 'meta'}
            className="min-w-0 grid-cols-[minmax(0,1fr)] [&>div]:min-w-0"
          >
            {errorText ? (
              <span
                role="alert"
                title={errorText}
                data-slot="profile-card-inline-error"
                className="text-error block truncate"
              >
                {errorText}
              </span>
            ) : (
              <span className="block truncate">{meta}</span>
            )}
          </ActionSwap>
        </div>
      ) : (
        <span />
      )}

      {showLiveRate !== undefined && <ProfileLiveRate visible={showLiveRate} />}
    </div>
  )
}

export function ProfileCardUsage({
  profile,
  inactive,
  featured,
  profiles,
  errorText,
  showLiveRate,
}: {
  profile: ProfileItem_Serialize
  inactive: boolean
  featured: boolean
  profiles?: ProfileItem_Serialize[]
  errorText?: string | null
  showLiveRate?: boolean
}) {
  if (getRemoteSource(profile)) {
    return (
      <ProfileCardSubscription
        profile={profile}
        featured={featured}
        errorText={errorText}
        showLiveRate={showLiveRate}
      />
    )
  }

  if (profiles) {
    const quotas = compositionMemberQuotasOf(profile, profiles)

    if (quotas.length) {
      return (
        <ProfileCardMemberQuotas
          quotas={quotas}
          featured={featured}
          errorText={errorText}
          showLiveRate={showLiveRate}
        />
      )
    }
  }

  if (inactive || !isConfigItem(profile)) {
    if (featured && (errorText || showLiveRate !== undefined)) {
      return (
        <ProfileCardMetaRow
          meta={null}
          errorText={errorText}
          showLiveRate={showLiveRate}
        />
      )
    }

    return null
  }

  return (
    <ProfileCardTraffic
      profile={profile}
      featured={featured}
      errorText={errorText}
      showLiveRate={showLiveRate}
    />
  )
}

export default function ProfileCardSubscription({
  profile,
  featured,
  errorText,
  showLiveRate,
}: {
  profile: ProfileItem_Serialize
  featured: boolean
  errorText?: string | null
  showLiveRate?: boolean
}) {
  const remote = getRemoteSource(profile)
  const quota = isConfigItem(profile)
    ? calculateSubscriptionQuota(remote?.subscription)
    : null
  const expiry = subscriptionExpiryTimestamp(remote?.subscription?.expire)
  const remainingLabel = m.profile_card_remaining()

  const metaParts = [
    remote?.updated_at
      ? m.profile_subscription_updated_at({
          updated: formatRelativeTime(
            remote.updated_at * 1000,
            Date.now(),
            getLocale(),
          ),
        })
      : null,
    expiry
      ? m.profile_subscription_expires_in({
          expires: formatDate(expiry, 'yyyy-MM-dd'),
        })
      : null,
  ].filter(Boolean)

  const metaText = metaParts.length > 0 ? metaParts.join(' · ') : null

  return (
    <div
      data-slot="profile-card-subscription"
      className={cn('flex min-h-0 flex-col', !featured && 'mt-auto')}
    >
      {isConfigItem(profile) && (
        <ProfileCardMetric
          featured={featured}
          label={remainingLabel}
          value={quota ? formatBytes(quota.remaining) : undefined}
          hint={
            quota
              ? m.profile_card_total({
                  total: formatBytes(quota.total),
                })
              : m.profile_card_quota_unknown()
          }
          showHint={featured || !quota}
          percent={quota?.remainingPercent}
          percentLabel={remainingLabel}
        >
          <AnimatePresence initial={false}>
            {quota && quota.overage > 0 && (
              <AnimatedItem key="overage">
                <p className="text-error pt-1 text-sm">
                  {m.profile_card_overage({
                    value: formatBytes(quota.overage),
                  })}
                </p>
              </AnimatedItem>
            )}
          </AnimatePresence>
        </ProfileCardMetric>
      )}

      {featured && (
        <ProfileCardMetaRow
          meta={metaText}
          errorText={errorText}
          showLiveRate={showLiveRate}
        />
      )}
    </div>
  )
}

function ProfileCardMetric({
  featured,
  label,
  value,
  hint,
  percent,
  percentLabel,
  children,
  showHint = true,
}: {
  featured: boolean
  label: string
  value?: string
  hint: string
  percent?: number
  percentLabel: string
  children?: ReactNode
  showHint?: boolean
}) {
  return (
    <div className="flex flex-col">
      <p
        className={cn(
          'text-on-surface-variant',
          featured ? 'text-sm leading-5' : 'text-[13px] leading-4.5',
        )}
      >
        {label}
      </p>

      {featured ? (
        <div className="flex flex-wrap items-baseline gap-x-3">
          {value !== undefined && (
            <span
              data-slot="profile-card-remaining"
              className="text-3xl leading-10 font-medium tabular-nums @md:text-4xl @md:leading-11"
            >
              {value}
            </span>
          )}

          {showHint && hint && (
            <span className="text-on-surface-variant text-sm leading-5">
              {hint}
            </span>
          )}
        </div>
      ) : (
        <>
          {value !== undefined && (
            <p
              data-slot="profile-card-remaining"
              className="text-[26px] leading-8.5 font-semibold tabular-nums"
            >
              {value}
            </p>
          )}

          {showHint && hint && (
            <p className="text-on-surface-variant text-xs leading-4.5">
              {hint}
            </p>
          )}
        </>
      )}

      {children}

      {percent !== undefined && (
        <SharedTooltipTrigger
          content={`${percentLabel} ${Math.round(percent)}%${hint ? ` · ${hint}` : ''}`}
        >
          <div data-slot="profile-card-quota" className="mt-2 w-full">
            <LinearProgress
              variant="flat"
              size="sm"
              value={percent}
              role="meter"
              aria-label={percentLabel}
            />
          </div>
        </SharedTooltipTrigger>
      )}
    </div>
  )
}

export type CompositionMemberQuota = {
  uid: string
  name: string
  quota: SubscriptionQuota
  expiry: number | null
}

/** Quota of each member of a composition; members without quota are skipped. */
export function compositionMemberQuotasOf(
  profile: ProfileItem_Serialize,
  profiles: ProfileItem_Serialize[],
): CompositionMemberQuota[] {
  if (!isConfigItem(profile) || profile.config.type !== 'composition') return []

  const uids = new Set([
    ...(profile.config.base ? [profile.config.base] : []),
    ...compositionMembersOf(profile).map((member) => member.profile),
  ])

  return [...uids].flatMap((uid) => {
    const member = profiles.find((item) => item.uid === uid)
    if (!member || !isConfigItem(member)) return []

    const subscription = getRemoteSource(member)?.subscription
    const quota = calculateSubscriptionQuota(subscription)
    if (!quota) return []

    return [
      {
        uid,
        name: member.name,
        quota,
        expiry: subscriptionExpiryTimestamp(subscription?.expire),
      },
    ]
  })
}

export function ProfileCardMemberQuotas({
  quotas,
  featured,
  errorText,
  showLiveRate,
}: {
  quotas: CompositionMemberQuota[]
  featured: boolean
  errorText?: string | null
  showLiveRate?: boolean
}) {
  const remainingLabel = m.profile_card_remaining()

  return (
    <div
      data-slot="profile-card-member-quotas"
      className={cn(
        'flex min-h-0 flex-col',
        featured ? 'gap-3' : 'mt-auto gap-2',
      )}
    >
      {quotas.map(({ uid, name, quota, expiry }) => (
        <div
          key={uid}
          data-slot="profile-card-member-quota"
          className="flex min-w-0 flex-col gap-1"
        >
          <div className="flex min-w-0 items-baseline justify-between gap-2 text-sm">
            <span className="truncate">{name}</span>
            <span className="shrink-0 font-medium tabular-nums">
              {formatBytes(quota.remaining)}
              <span className="text-on-surface-variant font-normal">
                {' '}
                {m.profile_card_total({ total: formatBytes(quota.total) })}
              </span>
            </span>
          </div>

          <SharedTooltipTrigger
            content={`${remainingLabel} ${Math.round(quota.remainingPercent)}%`}
          >
            <div data-slot="profile-card-quota" className="w-full">
              <LinearProgress
                variant="flat"
                size="sm"
                value={quota.remainingPercent}
                role="meter"
                aria-label={`${name} · ${remainingLabel}`}
              />
            </div>
          </SharedTooltipTrigger>

          {expiry && (
            <p className="text-on-surface-variant text-xs">
              {m.profile_subscription_expires_in({
                expires: formatDate(expiry, 'yyyy-MM-dd'),
              })}
            </p>
          )}
        </div>
      ))}

      {featured && (
        <ProfileCardMetaRow
          meta={null}
          errorText={errorText}
          showLiveRate={showLiveRate}
        />
      )}
    </div>
  )
}

export function ProfileCardTraffic({
  profile,
  featured,
  errorText,
  showLiveRate,
}: {
  profile: ProfileItem_Serialize
  featured: boolean
  errorText?: string | null
  showLiveRate?: boolean
}) {
  const report = useTrafficReport(
    {
      metric: 'bytes',
      query: {
        range: 'last24_hours',
        scope: 'all',
        filters: [{ dimension: 'profile', value: profile.uid }],
      },
      rankings: [],
      ranking_limit: 1,
      topology: null,
    },
    { refetchInterval: 10_000 },
  )
  const usage = report.data?.total
  const total = usage ? usage.bytes.upload + usage.bytes.download : undefined
  const hasTrafficBreakdown = Boolean(
    featured &&
    usage &&
    (usage.bytes.upload > 0 || usage.bytes.download > 0) &&
    !report.isPlaceholderData,
  )

  const breakdownHint = hasTrafficBreakdown
    ? [
        m.dashboard_widget_traffic_report_download({
          value: formatBytes(usage!.bytes.download),
        }),
        m.dashboard_widget_traffic_report_upload({
          value: formatBytes(usage!.bytes.upload),
        }),
      ].join(' · ')
    : ''

  const hint = report.isError
    ? m.profile_card_traffic_error()
    : !usage || report.isPlaceholderData
      ? m.profile_card_traffic_loading()
      : breakdownHint

  const isLocalFile = isConfigItem(profile) && profile.config.type === 'file'

  return (
    <div
      data-slot="profile-card-subscription"
      className={cn('flex min-h-0 flex-col', !featured && 'mt-auto gap-1.5')}
    >
      <ProfileCardMetric
        featured={featured}
        label={m.profile_card_recorded_traffic()}
        value={
          total !== undefined && !report.isPlaceholderData
            ? formatBytes(total)
            : undefined
        }
        hint={hint}
        percentLabel={m.profile_card_download_share()}
      />

      {featured ? (
        <ProfileCardMetaRow
          meta={
            isLocalFile ? <ProfileCardContentSummary uid={profile.uid} /> : null
          }
          errorText={errorText}
          showLiveRate={showLiveRate}
        />
      ) : (
        isLocalFile && <ProfileCardContentSummary uid={profile.uid} />
      )}
    </div>
  )
}
