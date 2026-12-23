import WarningRounded from '~icons/material-symbols/warning-rounded'
import { cva } from 'class-variance-authority'
import type { ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'
import { WidgetContent, WidgetMeta, WidgetMetric } from './core'
import { SubscriptionQuotaProgress } from './subscription-quota-progress'
import {
  SubscriptionQuotaTank,
  SubscriptionQuotaWave,
} from './subscription-quota-wave'
import type {
  SubscriptionQuotaDisplay,
  SubscriptionQuotaWaveStyle,
} from './widget-config'

const quotaChipVariants = cva(
  [
    'rounded-large inline-flex min-w-0 items-center gap-1 px-2 py-0.5',
    'text-[length:var(--w-text-meta)] leading-snug font-semibold',
  ],
  {
    variants: {
      tone: {
        quota: 'bg-error text-on-error',
        expiry: 'bg-tertiary-container text-on-tertiary-container',
      },
    },
  },
)

const quotaWarningLineVariants = cva(
  [
    'flex min-w-0 items-start gap-1',
    'text-[length:var(--w-text-meta)] leading-snug font-semibold',
  ],
  {
    variants: {
      tone: { quota: 'text-error', expiry: 'text-tertiary' },
    },
  },
)

export type SubscriptionQuotaWarning = {
  tone: 'quota' | 'expiry'
  text: string
}

/** What every display style shows, already worded. */
export type SubscriptionQuotaState = {
  // Null while there is no profile to measure.
  value: string | null
  // Null draws no graphic.
  percent: number | null
  isLow: boolean
  warning: SubscriptionQuotaWarning | null
  remaining: string | null
  expiryText: string | null
  notice: string | null
  isError: boolean
  // Offered in place of the value when the widget needs a target.
  action?: ReactNode
}

type LayoutProps = {
  state: SubscriptionQuotaState
  animateWave: boolean
}

function QuotaContent({ children }: { children: ReactNode }) {
  return (
    <WidgetContent
      className="pointer-events-none relative justify-start gap-0 pt-0"
      data-slot="subscription-quota-content"
    >
      {children}
    </WidgetContent>
  )
}

function QuotaTarget({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
      {children}
    </div>
  )
}

function QuotaPercent({ children }: { children: string }) {
  return (
    <WidgetMetric
      className="text-[length:clamp(1.625rem,20cqmin,4.5rem)]"
      data-slot="subscription-quota-percent"
    >
      {children}
    </WidgetMetric>
  )
}

function QuotaMetric({
  value,
  warning,
  className,
}: {
  value: string
  warning: SubscriptionQuotaWarning | null
  className: string
}) {
  return (
    <div
      className={cn('flex min-h-0 flex-1 gap-[var(--w-gap-sm)]', className)}
      data-slot="subscription-quota-metric"
    >
      <QuotaPercent>{value}</QuotaPercent>

      {warning && (
        <div
          className={quotaChipVariants({ tone: warning.tone })}
          data-slot="subscription-quota-chip"
          role="alert"
        >
          <WarningRounded className="size-3 shrink-0" aria-hidden="true" />

          <span className="line-clamp-2">{warning.text}</span>
        </div>
      )}
    </div>
  )
}

function QuotaNotice({
  notice,
  isError,
}: {
  notice: string
  isError: boolean
}) {
  return (
    <span
      className="truncate"
      data-slot="subscription-quota-notice"
      role={isError ? 'alert' : 'status'}
      aria-label={notice}
    >
      {notice}
    </span>
  )
}

function QuotaRemaining({ children }: { children: string }) {
  return (
    <span
      className="text-on-surface max-w-full shrink-0 truncate font-semibold"
      data-slot="subscription-quota-remaining"
    >
      {children}
    </span>
  )
}

function QuotaExpiry({ children }: { children: string }) {
  return (
    <span
      className="ml-auto min-w-0 truncate"
      data-slot="subscription-quota-expiry"
    >
      {children}
    </span>
  )
}

function QuotaFooter({ state }: { state: SubscriptionQuotaState }) {
  const { notice, isError, remaining, expiryText } = state

  return (
    <WidgetMeta
      className="flex min-w-0 shrink-0 justify-between gap-[var(--w-gap-sm)] tabular-nums"
      data-slot="subscription-quota-summary"
    >
      {notice ? (
        <QuotaNotice notice={notice} isError={isError} />
      ) : (
        <>
          {remaining && <QuotaRemaining>{remaining}</QuotaRemaining>}

          {expiryText && <QuotaExpiry>{expiryText}</QuotaExpiry>}
        </>
      )}
    </WidgetMeta>
  )
}

function QuotaWaterLayout({
  state,
  waveStyle,
  animateWave,
}: LayoutProps & { waveStyle: SubscriptionQuotaWaveStyle }) {
  return (
    // The water stays below the header even at 100%, so the header stays on the
    // plain card surface. The headroom leaves room for the wave crests.
    <div
      className="relative flex min-h-0 flex-1 flex-col [--quota-headroom:calc(var(--w-gap)+0.125rem)]"
      data-slot="subscription-quota-body"
    >
      {state.percent !== null && (
        <SubscriptionQuotaWave
          percent={state.percent}
          waveStyle={waveStyle}
          animateWave={animateWave}
          isLow={state.isLow}
        />
      )}

      <QuotaContent>
        {state.value === null ? (
          <QuotaTarget>{state.action}</QuotaTarget>
        ) : (
          <QuotaMetric
            value={state.value}
            warning={state.warning}
            className="items-end pb-[var(--w-gap-xs)]"
          />
        )}

        <QuotaFooter state={state} />
      </QuotaContent>
    </div>
  )
}

function QuotaProgressLayout({ state, animateWave }: LayoutProps) {
  return (
    <QuotaContent>
      {state.value === null ? (
        <QuotaTarget>{state.action}</QuotaTarget>
      ) : (
        <QuotaMetric
          value={state.value}
          warning={state.warning}
          className="items-center"
        />
      )}

      {state.percent !== null && (
        <div className="mb-[var(--w-gap-sm)] shrink-0">
          <SubscriptionQuotaProgress
            percent={state.percent}
            animateWave={animateWave}
            isLow={state.isLow}
          />
        </div>
      )}

      <QuotaFooter state={state} />
    </QuotaContent>
  )
}

// The column beside the tank is too narrow for a chip, so a warning takes the
// expiry line. A notice gets the full width below both.
function QuotaTankLayout({ state, animateWave }: LayoutProps) {
  const { value, percent, warning, remaining, expiryText, notice } = state

  return (
    <QuotaContent>
      {value === null ? (
        <QuotaTarget>{state.action}</QuotaTarget>
      ) : (
        <div className="flex min-h-0 flex-1 gap-[var(--w-gap-sm)] pt-[var(--w-gap-sm)]">
          <div className="flex min-w-0 flex-1 flex-col justify-end gap-0.5">
            <div
              className="mb-[var(--w-gap-xs)]"
              data-slot="subscription-quota-metric"
            >
              <QuotaPercent>{value}</QuotaPercent>
            </div>

            <WidgetMeta
              className="flex min-w-0 flex-col tabular-nums"
              data-slot="subscription-quota-summary"
            >
              {!notice && remaining && (
                <QuotaRemaining>{remaining}</QuotaRemaining>
              )}

              {!notice && !warning && expiryText && (
                <span
                  className="truncate"
                  data-slot="subscription-quota-expiry"
                >
                  {expiryText}
                </span>
              )}
            </WidgetMeta>

            {warning && (
              <div
                className={quotaWarningLineVariants({ tone: warning.tone })}
                data-slot="subscription-quota-warning"
                role="alert"
              >
                <WarningRounded
                  className="mt-0.5 size-3 shrink-0"
                  aria-hidden="true"
                />

                <span className="line-clamp-2 min-w-0">{warning.text}</span>
              </div>
            )}
          </div>

          {percent !== null && (
            <SubscriptionQuotaTank
              percent={percent}
              animateWave={animateWave}
              isLow={state.isLow}
            />
          )}
        </div>
      )}

      {notice && (
        <WidgetMeta
          className="mt-[var(--w-gap-xs)] flex min-w-0 shrink-0"
          data-slot="subscription-quota-footer"
        >
          <QuotaNotice notice={notice} isError={state.isError} />
        </WidgetMeta>
      )}
    </QuotaContent>
  )
}

export function SubscriptionQuotaLayout({
  display,
  waveStyle,
  ...props
}: LayoutProps & {
  display: SubscriptionQuotaDisplay
  waveStyle: SubscriptionQuotaWaveStyle
}) {
  switch (display) {
    case 'water':
      return <QuotaWaterLayout {...props} waveStyle={waveStyle} />
    case 'progress':
      return <QuotaProgressLayout {...props} />
    case 'tank':
      return <QuotaTankLayout {...props} />
  }
}
