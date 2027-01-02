import DataUsageRounded from '~icons/material-symbols/data-usage-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { useState, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { formatDate } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import {
  MutationUnconfirmedError,
  useProfileListing,
  useProfileMutations,
} from '@nyanpasu/query'
import { Link } from '@tanstack/react-router'
import {
  defineWidget,
  useWidgetConfig,
  useWidgetConfigActions,
  useWidgetContext,
  useWidgetInteractive,
  Widget,
  WidgetControls,
  WidgetHeader,
  WidgetTitle,
} from './core'
import {
  calculateSubscriptionQuota,
  isExpiryWarning,
  isQuotaWarning,
  resolveProfileTarget,
  subscriptionExpiryTimestamp,
} from './dashboard-daily-utils'
import {
  SubscriptionQuotaLayout,
  type SubscriptionQuotaWarning,
} from './subscription-quota-layouts'
import {
  DEFAULT_WIDGET_CONFIGS,
  WIDGET_CONFIG_NUMBER_RANGES,
  WidgetId,
} from './widget-config'
import {
  ConfigChoice,
  ConfigStepper,
  ConfigToggle,
} from './widget-config-fields'
import { ConfigGroup } from './widget-config-row'
import { SubscriptionTargetField } from './widget-reference-fields'

function SubscriptionQuotaView({
  overlay,
  header,
  children,
}: {
  overlay?: ReactNode
  header: ReactNode
  children: ReactNode
}) {
  return (
    <Widget
      scaling="proportional"
      data-widget-kind="subscription-quota"
      data-slot="subscription-quota-card"
    >
      {overlay}

      <WidgetHeader className="pointer-events-none relative flex-row items-center justify-between gap-2">
        {header}
      </WidgetHeader>

      {children}
    </Widget>
  )
}

const expiryDateText = (expiry: number | Date) =>
  m.dashboard_widget_subscription_quota_expires({
    date: formatDate(expiry, 'yyyy-MM-dd'),
  })

type ActionState = 'idle' | 'degraded' | 'unconfirmed' | 'failed'

function SubscriptionQuotaPreview() {
  const config = useWidgetConfig(WidgetId.SubscriptionQuota)

  return (
    <SubscriptionQuotaView header={<WidgetTitle />}>
      <SubscriptionQuotaLayout
        display={config.display}
        waveStyle={config.waveStyle}
        animateWave={config.animateWave}
        state={{
          value: config.showProgress ? '68%' : '—',
          percent: config.showProgress ? 68 : null,
          isLow: false,
          warning: null,
          remaining: config.showProgress
            ? m.dashboard_widget_subscription_quota_remaining({
                remaining: formatBytes(6.8 * 1024 ** 3),
                total: formatBytes(10 * 1024 ** 3),
              })
            : m.dashboard_widget_subscription_quota_unknown(),
          expiryText: config.showExpiry
            ? expiryDateText(new Date(2027, 11, 12))
            : null,
          notice: null,
          isError: false,
        }}
      />
    </SubscriptionQuotaView>
  )
}

function SubscriptionQuotaLive() {
  const query = useProfileListing()
  const { update } = useProfileMutations()
  const { enterEditMode } = useWidgetContext()
  const interactive = useWidgetInteractive()
  const config = useWidgetConfig(WidgetId.SubscriptionQuota)
  const [actionState, setActionState] = useState<ActionState>('idle')
  const [checkedAfterUnconfirmed, setCheckedAfterUnconfirmed] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [checkFailed, setCheckFailed] = useState(false)
  const profiles = query.data?.items ?? []
  const resolution = query.data
    ? resolveProfileTarget(profiles, query.data.current, config.target)
    : null
  const profile = resolution?.kind === 'selected' ? resolution.profile : null
  const subscription =
    profile?.type === 'config' && profile.config.type === 'file'
      ? profile.config.source.type === 'remote'
        ? profile.config.source.subscription
        : undefined
      : undefined
  const quota = calculateSubscriptionQuota(subscription)
  const expiry = subscriptionExpiryTimestamp(subscription?.expire)
  const isQuotaLow = isQuotaWarning(quota, config.quotaWarningPercent)
  const isExpiring = isExpiryWarning(
    expiry,
    config.expiryWarningDays,
    Date.now(),
  )

  const refresh = async () => {
    if (
      !profile ||
      !interactive ||
      update.isPending ||
      checkingStatus ||
      (actionState === 'unconfirmed' && !checkedAfterUnconfirmed)
    )
      return
    setActionState('idle')
    setCheckedAfterUnconfirmed(false)
    setCheckFailed(false)
    try {
      const outcome = await update.mutateAsync({
        uid: profile.uid,
        option: null,
      })
      setActionState(
        outcome.status === 'committed_degraded' ? 'degraded' : 'idle',
      )
    } catch (error) {
      setActionState(
        error instanceof MutationUnconfirmedError ? 'unconfirmed' : 'failed',
      )
      if (error instanceof MutationUnconfirmedError) {
        setCheckingStatus(true)
        try {
          await query.refetch()
        } catch {
          setCheckFailed(false)
        } finally {
          setCheckingStatus(false)
        }
      }
    }
  }

  const checkStatus = async () => {
    if (!interactive || checkingStatus) return
    setCheckingStatus(true)
    setCheckFailed(false)
    try {
      const result = await query.refetch()
      if (result.isError || result.data == null) {
        setCheckFailed(true)
        setCheckedAfterUnconfirmed(false)
      } else {
        setCheckedAfterUnconfirmed(true)
      }
    } catch {
      setCheckFailed(true)
      setCheckedAfterUnconfirmed(false)
    } finally {
      setCheckingStatus(false)
    }
  }

  const statusText = () => {
    if (query.isPending) return m.dashboard_widget_subscription_quota_loading()
    if (query.isError && !query.data)
      return m.dashboard_widget_subscription_quota_load_failed()
    if (resolution?.kind === 'needs_selection')
      return m.dashboard_widget_subscription_quota_choose_target()
    if (resolution?.kind === 'missing')
      return m.dashboard_widget_subscription_quota_target_missing()
    if (resolution?.kind === 'unsupported')
      return m.dashboard_widget_subscription_quota_target_unsupported()
    return null
  }

  const targetMessage = statusText()
  const needsCheck = actionState === 'unconfirmed' && !checkedAfterUnconfirmed
  const footerNotice = () => {
    if (targetMessage) return targetMessage
    if (checkFailed) return m.dashboard_widget_operation_check_failed()
    if (actionState === 'failed')
      return m.dashboard_widget_subscription_quota_refresh_failed()
    if (actionState === 'unconfirmed')
      return m.dashboard_widget_subscription_quota_unconfirmed()
    if (actionState === 'degraded')
      return m.dashboard_widget_subscription_quota_committed_degraded()
    if (query.isError && query.data)
      return m.dashboard_widget_subscription_quota_stale_error()
    return null
  }
  const noticeIsError = query.isError || checkFailed || actionState === 'failed'
  const warning = (): SubscriptionQuotaWarning | null => {
    if (quota && quota.overage > 0)
      return {
        tone: 'quota',
        text: m.dashboard_widget_subscription_quota_overage({
          value: formatBytes(quota.overage),
        }),
      }
    if (isQuotaLow)
      return {
        tone: 'quota',
        text: m.dashboard_widget_subscription_quota_low_chip(),
      }
    if (isExpiring)
      return {
        tone: 'expiry',
        text: m.dashboard_widget_subscription_quota_expiring_chip(),
      }
    return null
  }
  const metricValue = () => {
    if (targetMessage || !profile) return null
    return quota ? `${Math.round(quota.remainingPercent)}%` : '—'
  }
  const remainingText = () => {
    if (quota)
      return m.dashboard_widget_subscription_quota_remaining({
        remaining: formatBytes(quota.remaining),
        total: formatBytes(quota.total),
      })
    return profile ? m.dashboard_widget_subscription_quota_unknown() : null
  }
  const expiryText = () => {
    if (!profile || !config.showExpiry) return null
    return expiry
      ? expiryDateText(expiry)
      : m.dashboard_widget_subscription_quota_expiry_unknown()
  }
  const needsTarget =
    resolution?.kind === 'needs_selection' ||
    resolution?.kind === 'missing' ||
    resolution?.kind === 'unsupported'
  const refreshLabel = needsCheck
    ? m.dashboard_widget_operation_check()
    : m.dashboard_widget_subscription_quota_refresh()

  const header = (
    <>
      <WidgetTitle className="flex-1" data-slot="subscription-quota-title">
        {profile?.name ?? m.dashboard_widget_subscription_quota_configure()}
      </WidgetTitle>
      {profile && (
        <WidgetControls>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="raised"
                className="size-7"
                icon
                aria-label={refreshLabel}
                disabled={!interactive || update.isPending || checkingStatus}
                loading={update.isPending || checkingStatus}
                onClick={needsCheck ? checkStatus : refresh}
              >
                <RefreshRounded className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{refreshLabel}</TooltipContent>
          </Tooltip>
        </WidgetControls>
      )}
    </>
  )

  return (
    <SubscriptionQuotaView
      overlay={
        profile &&
        !targetMessage && (
          <Link
            className="hover:bg-on-surface/12 active:bg-on-surface/16 dark:hover:bg-on-surface/5 dark:active:bg-on-surface/10 focus-visible:outline-primary rounded-extra-large absolute inset-0 z-10 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
            data-slot="subscription-quota-details"
            aria-label={`${profile.name}: ${m.dashboard_widget_subscription_quota_details()}`}
            aria-disabled={!interactive}
            tabIndex={interactive ? 0 : -1}
            onClick={(event) => {
              if (!interactive) event.preventDefault()
            }}
            to="/main/profiles/$type/detail/$uid"
            params={{ type: 'profile', uid: profile.uid }}
          />
        )
      }
      header={header}
    >
      <SubscriptionQuotaLayout
        display={config.display}
        waveStyle={config.waveStyle}
        animateWave={config.animateWave}
        state={{
          value: metricValue(),
          percent:
            quota && config.showProgress && !targetMessage
              ? quota.remainingPercent
              : null,
          isLow: isQuotaLow,
          warning: warning(),
          remaining: remainingText(),
          expiryText: expiryText(),
          notice: footerNotice(),
          isError: noticeIsError,
          action: needsTarget && (
            <Button
              variant="raised"
              className="pointer-events-auto relative z-20 h-8 min-w-0 px-3 text-xs"
              onClick={enterEditMode}
            >
              {m.dashboard_widget_subscription_quota_configure()}
            </Button>
          ),
        }}
      />
    </SubscriptionQuotaView>
  )
}

function SubscriptionQuotaConfigForm() {
  const { config, disabled, updateConfig } = useWidgetConfigActions(
    WidgetId.SubscriptionQuota,
  )

  return (
    <>
      <ConfigGroup>
        <SubscriptionTargetField
          target={config.target}
          disabled={disabled}
          onChange={(target) => updateConfig({ target })}
        />
      </ConfigGroup>

      <ConfigGroup>
        <ConfigToggle
          label={m.dashboard_widget_config_expiry()}
          checked={config.showExpiry}
          disabled={disabled}
          onChange={(showExpiry) => updateConfig({ showExpiry })}
        />
        <ConfigToggle
          label={m.dashboard_widget_config_progress()}
          checked={config.showProgress}
          disabled={disabled}
          onChange={(showProgress) => updateConfig({ showProgress })}
        />
        <ConfigChoice
          label={m.dashboard_widget_subscription_quota_config_display()}
          value={config.display}
          options={[
            {
              value: 'water',
              label:
                m.dashboard_widget_subscription_quota_config_display_water(),
            },
            {
              value: 'progress',
              label:
                m.dashboard_widget_subscription_quota_config_display_progress(),
            },
            {
              value: 'tank',
              label:
                m.dashboard_widget_subscription_quota_config_display_tank(),
            },
          ]}
          disabled={disabled || !config.showProgress}
          onChange={(display) => updateConfig({ display })}
        />
        <ConfigChoice
          label={m.dashboard_widget_subscription_quota_config_wave_style()}
          value={config.waveStyle}
          options={[
            {
              value: 'filled',
              label: m.dashboard_widget_subscription_quota_config_wave_filled(),
            },
            {
              value: 'outline',
              label:
                m.dashboard_widget_subscription_quota_config_wave_outline(),
            },
          ]}
          disabled={
            disabled || !config.showProgress || config.display !== 'water'
          }
          onChange={(waveStyle) => updateConfig({ waveStyle })}
        />
        <ConfigToggle
          label={m.dashboard_widget_subscription_quota_config_wave_animation()}
          checked={config.animateWave}
          disabled={disabled || !config.showProgress}
          onChange={(animateWave) => updateConfig({ animateWave })}
        />
      </ConfigGroup>

      <ConfigGroup>
        <ConfigStepper
          label={m.dashboard_widget_config_expiry_threshold()}
          value={config.expiryWarningDays}
          range={WIDGET_CONFIG_NUMBER_RANGES.expiryWarningDays}
          disabled={disabled}
          onChange={(expiryWarningDays) => updateConfig({ expiryWarningDays })}
        />
        <ConfigStepper
          label={m.dashboard_widget_config_quota_threshold()}
          value={config.quotaWarningPercent}
          range={WIDGET_CONFIG_NUMBER_RANGES.quotaWarningPercent}
          disabled={disabled}
          onChange={(quotaWarningPercent) =>
            updateConfig({ quotaWarningPercent })
          }
        />
      </ConfigGroup>
    </>
  )
}

export const subscriptionQuotaWidget = defineWidget({
  id: WidgetId.SubscriptionQuota,
  category: 'subscription',
  title: m.dashboard_widget_subscription_quota_title,
  description: m.dashboard_widget_subscription_quota_description,
  icon: DataUsageRounded,
  size: { minW: 3, minH: 2, defaultW: 4, defaultH: 3 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
  Component: SubscriptionQuotaLive,
  Preview: SubscriptionQuotaPreview,
  ConfigForm: SubscriptionQuotaConfigForm,
})
