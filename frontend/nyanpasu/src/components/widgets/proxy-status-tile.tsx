import NetworkPingRounded from '~icons/material-symbols/network-ping-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { cva } from 'class-variance-authority'
import { motion, useReducedMotion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { StatusShape, type StatusShapeState } from '@nyanpasu/ui/status-shape'
import {
  useSystemProxy,
  useTransparentProxy,
  useTunMode,
} from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import {
  useClashConfig,
  useCoreView,
  useSystemProxy as useSystemProxyStatus,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

type ProxyStatusTileTone = 'off' | 'on' | 'problem'

const proxyStatusTileVariants = cva(
  [
    '@container relative isolate flex h-full min-h-0 min-w-0 flex-1',
    'overflow-hidden',
    'rounded-extra-large active:rounded-large',
    'flex-col items-start justify-between gap-1 text-left',
    'px-[var(--w-pad-x)] py-[var(--w-pad-y)]',
    'group-has-[>:nth-child(3)]/tiles:px-2.5',
    'focus-visible:-outline-offset-4',
  ],
  {
    variants: {
      tone: {
        off: [
          'text-on-surface',
          'bg-surface-container-lowest hover:bg-surface-container-lowest',
          'dark:bg-surface-container dark:hover:bg-surface-container',
          'enabled:hover:bg-surface-container-high',
          'enabled:active:bg-surface-container-highest',
          'dark:enabled:hover:bg-surface-container',
          'dark:enabled:active:bg-surface-container',
          'dark:enabled:hover:brightness-105',
        ],
        on: [
          'bg-primary text-on-primary hover:bg-primary',
          'focus-visible:outline-on-primary',
          'enabled:hover:brightness-95 dark:enabled:hover:brightness-105',
        ],
        problem: [
          'text-on-surface',
          'bg-surface-container-lowest hover:bg-surface-container-lowest',
          'dark:bg-surface-container dark:hover:bg-surface-container',
          'enabled:hover:bg-surface-container-high',
          'enabled:active:bg-surface-container-highest',
          'dark:enabled:hover:bg-surface-container',
          'dark:enabled:active:bg-surface-container',
          'dark:enabled:hover:brightness-105',
        ],
      },
      unavailable: {
        true: 'cursor-not-allowed',
        false: '',
      },
    },
    compoundVariants: [
      { tone: 'off', unavailable: true, className: 'text-on-surface/38' },
    ],
  },
)

const proxyStatusTileStateVariants = cva(
  [
    'line-clamp-2 max-w-full whitespace-normal',
    'text-[length:var(--w-text-body)] leading-tight font-medium',
  ],
  {
    variants: {
      tone: {
        off: 'text-on-surface-variant',
        on: '',
        problem: 'text-error',
      },
    },
  },
)

const proxyStatusShapeColorVariants = cva('', {
  variants: {
    tone: {
      off: 'text-on-surface',
      on: 'text-on-primary',
      problem: 'text-error',
    },
  },
})

type ProxyStatusTileProps = {
  icon: ReactNode
  label: string
  active: boolean
  pending?: boolean
  /** Why the proxy is on but does not work. */
  problem?: string
  /** Lets the active tile take more of the row. */
  elastic: boolean
  disabled?: boolean
  /** The setting cannot be changed, as opposed to the widget being edited. */
  unavailable?: boolean
  title?: string
  onClick?: () => void
}

function ProxyStatusTile({
  icon,
  label,
  active,
  pending = false,
  problem,
  elastic,
  disabled,
  unavailable = false,
  title,
  onClick,
}: ProxyStatusTileProps) {
  const reducedMotion = useReducedMotion()

  // The setting can change before the work ends; the surface follows only
  // once it has, so a tile turns primary on success.
  const [settledActive, setSettledActive] = useState(active)
  if (!pending && settledActive !== active) {
    setSettledActive(active)
  }
  const shownActive = pending ? settledActive : active

  const tone: ProxyStatusTileTone =
    problem && !pending ? 'problem' : shownActive ? 'on' : 'off'
  const shapeState: StatusShapeState = pending
    ? 'running'
    : problem
      ? 'error'
      : shownActive
        ? 'active'
        : 'idle'
  const stateText = pending
    ? shownActive
      ? m.dashboard_widget_proxy_shortcuts_state_turning_off()
      : m.dashboard_widget_proxy_shortcuts_state_turning_on()
    : (problem ??
      (shownActive
        ? m.dashboard_widget_proxy_shortcuts_state_on()
        : m.dashboard_widget_proxy_shortcuts_state_off()))

  return (
    <Button
      asChild
      variant="flat"
      disabled={disabled || pending}
      className={cn(
        proxyStatusTileVariants({ tone, unavailable }),
        // Lets the dashboard drag the widget by a tile while it is edited.
        disabled && !unavailable && !pending && 'pointer-events-none',
      )}
      title={title ?? problem}
      onClick={onClick}
    >
      <motion.button
        type="button"
        role="switch"
        aria-checked={active}
        aria-busy={pending}
        aria-label={label}
        data-slot="proxy-status-tile"
        data-state={shapeState}
        initial={false}
        animate={{ flexGrow: elastic && shownActive ? 1.65 : 1 }}
        transition={{
          duration: reducedMotion ? 0 : 0.38,
          ease: [0.22, 1, 0.36, 1],
        }}
      >
        <StatusShape
          state={shapeState}
          className={proxyStatusShapeColorVariants({ tone })}
          shapeClassName={cn(
            '-top-7.5 -right-7.5 size-28',
            'group-has-[>:nth-child(3)]/tiles:-top-6.5',
            'group-has-[>:nth-child(3)]/tiles:-right-6.5',
            'group-has-[>:nth-child(3)]/tiles:size-[min(5.25rem,calc(100cqi+1.25rem))]',
          )}
        />

        <span
          data-slot="proxy-status-tile-icon"
          className={cn(
            'relative z-10 block shrink-0 [&_svg]:size-full',
            'size-[min(var(--w-icon-lg),2.25rem)]',
          )}
        >
          {icon}
        </span>

        <span className="relative z-10 flex w-full min-w-0 flex-col gap-0.5">
          <span
            data-slot="proxy-status-tile-label"
            className={cn(
              'truncate text-[length:var(--w-text-title)] leading-tight',
              'font-semibold @max-[6rem]:text-xs',
              // Three tiles are too narrow for a one-line name.
              'group-has-[>:nth-child(3)]/tiles:line-clamp-2',
              'group-has-[>:nth-child(3)]/tiles:break-words',
              'group-has-[>:nth-child(3)]/tiles:whitespace-normal',
            )}
          >
            {label}
          </span>

          <span
            data-slot="proxy-status-tile-state"
            className={proxyStatusTileStateVariants({ tone })}
          >
            {stateText}
          </span>
        </span>
      </motion.button>
    </Button>
  )
}

type LiveProxyStatusTileProps = {
  elastic: boolean
  interactive: boolean
}

export function SystemProxyStatusTile({
  elastic,
  interactive,
}: LiveProxyStatusTileProps) {
  const { visible, execute, isPending, isActive, disabled } = useSystemProxy()

  const { data: status } = useSystemProxyStatus()
  const {
    query: { data: clashConfig },
  } = useClashConfig()

  const mixedPort = clashConfig?.['mixed-port']
  const occupied =
    isActive &&
    status?.enable &&
    mixedPort != null &&
    Number(status.server.split(':')[1]) !== mixedPort

  if (!visible) return null

  return (
    <ProxyStatusTile
      icon={<NetworkPingRounded />}
      label={m.settings_system_proxy_system_proxy_label()}
      active={isActive}
      pending={isPending}
      problem={
        occupied ? m.dashboard_widget_proxy_status_occupied() : undefined
      }
      elastic={elastic}
      disabled={disabled || !interactive}
      unavailable={disabled}
      onClick={execute}
    />
  )
}

export function TunModeStatusTile({
  elastic,
  interactive,
}: LiveProxyStatusTileProps) {
  const { execute, isPending, isActive, disabled, reason } = useTunMode()

  const {
    view: { tunInactive },
  } = useCoreView()

  return (
    <ProxyStatusTile
      icon={<SettingsEthernetRounded />}
      label={m.settings_system_proxy_tun_mode_label()}
      active={isActive}
      pending={isPending}
      problem={
        isActive && tunInactive
          ? m.dashboard_widget_proxy_status_tun_inactive()
          : undefined
      }
      elastic={elastic}
      disabled={disabled || !interactive}
      unavailable={disabled}
      title={reason}
      onClick={execute}
    />
  )
}

export function TransparentProxyStatusTile({
  elastic,
  interactive,
}: LiveProxyStatusTileProps) {
  const proxy = useTransparentProxy()

  const handleClick = proxy.execute

  if (!proxy.visible) return null

  return (
    <ProxyStatusTile
      icon={<ShieldRounded />}
      label={m.settings_clash_transparent_proxy_label()}
      active={proxy.isActive}
      pending={proxy.isPending}
      elastic={elastic}
      disabled={proxy.disabled || !interactive}
      unavailable={proxy.disabled}
      title={proxy.reason}
      onClick={handleClick}
    />
  )
}

const previewTiles = {
  system: {
    icon: NetworkPingRounded,
    label: m.settings_system_proxy_system_proxy_label,
  },
  tun: {
    icon: SettingsEthernetRounded,
    label: m.settings_system_proxy_tun_mode_label,
  },
  transparent: {
    icon: ShieldRounded,
    label: m.settings_clash_transparent_proxy_label,
  },
}

/** A static tile with sample data, for previews that must not query. */
export function ProxyStatusPreviewTile({
  kind,
  elastic,
}: {
  kind: keyof typeof previewTiles
  elastic: boolean
}) {
  const { icon: Icon, label } = previewTiles[kind]

  return (
    <ProxyStatusTile
      icon={<Icon />}
      label={label()}
      active={kind === 'system'}
      elastic={elastic}
      disabled
    />
  )
}
