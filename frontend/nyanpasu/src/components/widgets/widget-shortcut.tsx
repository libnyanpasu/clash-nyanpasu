import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import NetworkPingRounded from '~icons/material-symbols/network-ping-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { Fragment, useMemo, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { LauncherMenuChipButton } from '@nyanpasu/ui/launcher-menu'
import { ShapeToggle } from '@nyanpasu/ui/shape-toggle'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import {
  SystemProxyButton,
  TransparentProxyButton,
  TunModeButton,
} from '@/components/settings/system-proxy'
import { useTransparentProxy, useTunMode } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { PlatformLinux, useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  useClashConfig,
  useClashSetting,
  useCoreView,
  useSetting,
  useSystemProxy,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import {
  defineWidget,
  useWidgetConfig,
  useWidgetConfigActions,
  useWidgetInteractive,
  Widget,
  WidgetContent,
  WidgetControls,
  WidgetHeader,
  WidgetTitle,
} from './core'
import { DEFAULT_WIDGET_CONFIGS, WidgetId } from './widget-config'
import { ConfigChoice } from './widget-config-fields'
import { ConfigGroup, ConfigRow } from './widget-config-row'

enum ProxyStatus {
  SYSTEM = 'system',
  TUN = 'tun',
  TUN_INACTIVE = 'tun_inactive',
  TRANSPARENT = 'transparent',
  OCCUPIED = 'occupied',
  DISABLED = 'disabled',
}

const proxyShortcutButtons = [
  {
    value: 'system',
    label: m.dashboard_widget_proxy_shortcuts_config_system,
  },
  {
    value: 'tun',
    label: m.settings_system_proxy_tun_mode_label,
  },
] as const

const proxyStatusMessages = {
  [ProxyStatus.SYSTEM]: m.dashboard_widget_proxy_status_success_system,
  [ProxyStatus.TUN]: m.dashboard_widget_proxy_status_success_tun,
  [ProxyStatus.TUN_INACTIVE]: m.dashboard_widget_proxy_status_tun_inactive,
  [ProxyStatus.TRANSPARENT]: m.settings_clash_transparent_proxy_label,
  [ProxyStatus.OCCUPIED]: m.dashboard_widget_proxy_status_occupied,
  [ProxyStatus.DISABLED]: m.dashboard_widget_proxy_status_disabled,
}

function ProxyShortcutsFrame({
  header,
  content,
}: {
  header: ReactNode
  content: ReactNode
}) {
  return (
    <Widget scaling="proportional" data-widget-kind="proxy-shortcuts">
      {header}

      <WidgetContent
        className="flex-row items-stretch justify-center gap-[var(--w-gap-sm)] py-[var(--w-pad-y)]"
        data-slot="proxy-shortcut-buttons"
      >
        {content}
      </WidgetContent>
    </Widget>
  )
}

const ProxyTitleRow = () => {
  const { value: enableSystemProxy } = useSetting('enable_system_proxy')

  const { value: enableTunMode } = useClashSetting('enable_tun_mode')

  const {
    view: { tunInactive },
  } = useCoreView()

  const transparentProxy = useTransparentProxy()

  const { inactiveReason: tunInactiveReason } = useTunMode()

  const { data: systemProxyStatus } = useSystemProxy()

  const {
    query: { data: clashConfigs },
  } = useClashConfig()

  const interactive = useWidgetInteractive()

  const status = useMemo<ProxyStatus>(() => {
    if (enableTunMode && !tunInactive && !tunInactiveReason) {
      return ProxyStatus.TUN
    }

    if (
      transparentProxy.visible &&
      transparentProxy.isActive &&
      transparentProxy.status?.active
    ) {
      return ProxyStatus.TRANSPARENT
    }

    if (enableSystemProxy) {
      if (systemProxyStatus?.enable) {
        const port = Number(systemProxyStatus.server.split(':')[1])

        if (port === clashConfigs?.['mixed-port']) {
          return ProxyStatus.SYSTEM
        }

        return ProxyStatus.OCCUPIED
      }
    }

    return enableTunMode ? ProxyStatus.TUN_INACTIVE : ProxyStatus.DISABLED
  }, [
    enableSystemProxy,
    enableTunMode,
    tunInactive,
    tunInactiveReason,
    systemProxyStatus,
    clashConfigs,
    transparentProxy.visible,
    transparentProxy.isActive,
    transparentProxy.status?.active,
  ])

  return (
    <WidgetHeader>
      <WidgetTitle />

      <WidgetControls>
        <Button
          variant="raised"
          className={cn(
            'flex h-6 min-w-0 items-center px-0',
            status === ProxyStatus.DISABLED &&
              'bg-secondary-container hover:bg-on-secondary',
            (status === ProxyStatus.OCCUPIED ||
              status === ProxyStatus.TUN_INACTIVE) &&
              'bg-error-container hover:bg-on-error',
            status === ProxyStatus.SYSTEM &&
              'bg-primary-container hover:bg-on-primary',
            status === ProxyStatus.TRANSPARENT &&
              'bg-tertiary-container hover:bg-on-tertiary',
            status === ProxyStatus.TUN &&
              'bg-tertiary-container hover:bg-on-tertiary',
            tunInactiveReason &&
              'bg-tertiary-container text-on-tertiary-container',
          )}
          asChild
        >
          <Link
            aria-disabled={!interactive}
            tabIndex={interactive ? 0 : -1}
            onClick={(event) => {
              if (!interactive) event.preventDefault()
            }}
            to="/main/settings/system/proxy"
          >
            <TextMarquee className="px-2" fadeEdges fadeWidth={8}>
              {tunInactiveReason ?? proxyStatusMessages[status]()}
            </TextMarquee>
          </Link>
        </Button>
      </WidgetControls>
    </WidgetHeader>
  )
}

function ProxyShortcutsPreviewHeader() {
  return (
    <WidgetHeader>
      <WidgetTitle />

      <WidgetControls>
        <Button
          variant="raised"
          disabled
          className="bg-primary-container text-on-primary-container flex h-6 min-w-0 items-center px-2 text-xs"
        >
          {m.dashboard_widget_proxy_status_success_system()}
        </Button>
      </WidgetControls>
    </WidgetHeader>
  )
}

function ProxyShortcutsButtons({ preview }: { preview: boolean }) {
  const config = useWidgetConfig(WidgetId.ProxyShortcuts)
  const interactive = useWidgetInteractive()
  const buttons = [
    ...(config.order === 'system-first'
      ? ['system', 'tun']
      : ['tun', 'system']),
    'transparent',
  ]

  return (
    <>
      {buttons
        .filter((button) =>
          config.buttons.includes(button as 'system' | 'tun' | 'transparent'),
        )
        .map((button) => {
          const content = preview ? (
            <ShapeToggle
              disabled
              active={button === 'system'}
              elastic={config.layout === 'flex'}
              icon={
                button === 'system' ? (
                  <NetworkPingRounded />
                ) : button === 'tun' ? (
                  <SettingsEthernetRounded />
                ) : (
                  <ShieldRounded />
                )
              }
              label={
                button === 'system'
                  ? m.settings_system_proxy_system_proxy_label()
                  : button === 'tun'
                    ? m.settings_system_proxy_tun_mode_label()
                    : m.settings_clash_transparent_proxy_label()
              }
            />
          ) : button === 'system' ? (
            <SystemProxyButton
              presentation="cookie"
              elastic={config.layout === 'flex'}
              disabled={!interactive}
            />
          ) : button === 'tun' ? (
            <TunModeButton
              presentation="cookie"
              elastic={config.layout === 'flex'}
              disabled={!interactive}
            />
          ) : (
            <TransparentProxyButton
              elastic={config.layout === 'flex'}
              disabled={!interactive}
            />
          )
          return button === 'transparent' ? (
            <PlatformLinux key={button}>{content}</PlatformLinux>
          ) : (
            <Fragment key={button}>{content}</Fragment>
          )
        })}
    </>
  )
}

function ProxyShortcutsLive() {
  return (
    <ProxyShortcutsFrame
      header={<ProxyTitleRow />}
      content={<ProxyShortcutsButtons preview={false} />}
    />
  )
}

function ProxyShortcutsPreview() {
  return (
    <ProxyShortcutsFrame
      header={<ProxyShortcutsPreviewHeader />}
      content={<ProxyShortcutsButtons preview />}
    />
  )
}

function ProxyShortcutsConfigForm() {
  const showTransparent = useMatchesPlatform({
    surface: 'desktop',
    clientOs: 'linux',
  })
  const { config, disabled, updateConfig } = useWidgetConfigActions(
    WidgetId.ProxyShortcuts,
  )

  const visibleButtons = config.buttons.filter(
    (button) => button !== 'transparent' || showTransparent,
  )
  const buttonsLabel =
    visibleButtons.length === (showTransparent ? 3 : 2)
      ? m.dashboard_widget_proxy_shortcuts_config_both()
      : config.buttons
          .filter((button) => button !== 'transparent' || showTransparent)
          .map((button) =>
            button === 'system'
              ? m.dashboard_widget_proxy_shortcuts_config_system()
              : button === 'tun'
                ? m.settings_system_proxy_tun_mode_label()
                : m.settings_clash_transparent_proxy_label(),
          )
          .join(', ')

  return (
    <ConfigGroup>
      <ConfigChoice
        label={m.dashboard_widget_proxy_mode_config_layout()}
        value={config.layout}
        disabled={disabled}
        options={[
          {
            value: 'equal',
            label: m.dashboard_widget_proxy_shortcuts_config_equal(),
          },
          {
            value: 'flex',
            label: m.dashboard_widget_proxy_mode_config_flex(),
          },
        ]}
        onChange={(layout) => updateConfig({ layout })}
      />
      <ConfigRow label={m.dashboard_widget_proxy_shortcuts_config_buttons()}>
        <DropdownMenu align="end">
          <DropdownMenuTrigger asChild>
            <LauncherMenuChipButton
              disabled={disabled}
              aria-label={m.dashboard_widget_proxy_shortcuts_config_buttons()}
            >
              <span className="truncate">{buttonsLabel}</span>
              <ArrowDropDownRounded
                className="size-4 shrink-0"
                aria-hidden="true"
              />
            </LauncherMenuChipButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {(
              [
                ...proxyShortcutButtons,
                ...(showTransparent
                  ? [
                      {
                        value: 'transparent' as const,
                        label: m.settings_clash_transparent_proxy_label,
                      },
                    ]
                  : []),
              ] as const
            ).map(({ value, label }) => (
              <DropdownMenuCheckboxItem
                key={value}
                checked={config.buttons.includes(value)}
                disabled={
                  disabled ||
                  (config.buttons.includes(value) &&
                    config.buttons.filter(
                      (button) => button !== 'transparent' || showTransparent,
                    ).length === 1)
                }
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) =>
                  updateConfig({
                    buttons: checked
                      ? [...config.buttons, value]
                      : config.buttons.filter((button) => button !== value),
                  })
                }
              >
                {label()}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </ConfigRow>
      {config.buttons.includes('system') && config.buttons.includes('tun') && (
        <ConfigChoice
          label={m.dashboard_widget_proxy_shortcuts_config_order()}
          value={config.order}
          disabled={disabled}
          options={[
            {
              value: 'system-first',
              label: m.dashboard_widget_proxy_shortcuts_config_system_first(),
            },
            {
              value: 'tun-first',
              label: m.dashboard_widget_proxy_shortcuts_config_tun_first(),
            },
          ]}
          onChange={(order) => updateConfig({ order })}
        />
      )}
    </ConfigGroup>
  )
}

export const proxyShortcutsWidget = defineWidget({
  id: WidgetId.ProxyShortcuts,
  category: 'controls',
  title: m.dashboard_widget_proxy_status,
  description: m.dashboard_widget_proxy_status_description,
  icon: SettingsEthernetRounded,
  size: { minW: 3, minH: 2, defaultW: 3, defaultH: 2 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.ProxyShortcuts],
  Component: ProxyShortcutsLive,
  Preview: ProxyShortcutsPreview,
  ConfigForm: ProxyShortcutsConfigForm,
})
