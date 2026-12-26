import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import { Fragment } from 'react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { LauncherMenuChipButton } from '@nyanpasu/ui/launcher-menu'
import { useSystemProxyVisible } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  defineWidget,
  useWidgetConfig,
  useWidgetConfigActions,
  useWidgetContext,
  useWidgetInteractive,
  Widget,
  WidgetContent,
} from './core'
import {
  ProxyStatusPreviewTile,
  SystemProxyStatusTile,
  TransparentProxyStatusTile,
  TunModeStatusTile,
} from './proxy-status-tile'
import { DEFAULT_WIDGET_CONFIGS, WidgetId } from './widget-config'
import { ConfigChoice } from './widget-config-fields'
import { ConfigGroup, ConfigRow } from './widget-config-row'

const proxyShortcutButtons = [
  {
    value: 'system',
    label: m.dashboard_widget_proxy_shortcuts_config_system,
  },
  {
    value: 'tun',
    label: m.settings_system_proxy_tun_mode_label,
  },
  {
    value: 'transparent',
    label: m.settings_clash_transparent_proxy_label,
  },
] as const

type ProxyShortcut = 'system' | 'tun' | 'transparent'

/** The proxies this host can switch. A router has none of the desktop's yet. */
function useSupportedShortcuts(): readonly ProxyShortcut[] {
  const isOpenwrt = useMatchesPlatform('openwrt')
  const isLinux = useMatchesPlatform('linux')
  const showSystem = useSystemProxyVisible()
  if (isOpenwrt) return []
  return [
    ...(showSystem ? (['system'] as const) : []),
    'tun',
    ...(isLinux ? (['transparent'] as const) : []),
  ]
}

function ProxyShortcutsTiles({ preview }: { preview: boolean }) {
  const config = useWidgetConfig(WidgetId.ProxyShortcuts)
  const interactive = useWidgetInteractive()
  const { definition } = useWidgetContext()
  const elastic = config.layout === 'flex'
  const supported = useSupportedShortcuts()
  const chosen = supported.filter((button) => config.buttons.includes(button))
  // A dashboard saved on another host may hold only what this one lacks.
  const shown = chosen.length > 0 ? chosen : supported
  const buttons = [
    ...(config.order === 'system-first'
      ? (['system', 'tun'] as const)
      : (['tun', 'system'] as const)),
    'transparent' as const,
  ]

  return (
    // The tiles are the surface, so the widget card paints none of its own.
    <Widget
      scaling="proportional"
      data-widget-kind="proxy-shortcuts"
      className="bg-transparent! dark:bg-transparent!"
    >
      <WidgetContent
        layout="flush"
        role="group"
        aria-label={definition.title()}
        className="group/tiles flex-row items-stretch"
        data-slot="proxy-shortcut-buttons"
      >
        {buttons
          .filter((button) => shown.includes(button))
          .map((button) => {
            const content = preview ? (
              <ProxyStatusPreviewTile kind={button} elastic={elastic} />
            ) : button === 'system' ? (
              <SystemProxyStatusTile
                elastic={elastic}
                interactive={interactive}
              />
            ) : button === 'tun' ? (
              <TunModeStatusTile elastic={elastic} interactive={interactive} />
            ) : (
              <TransparentProxyStatusTile
                elastic={elastic}
                interactive={interactive}
              />
            )

            return <Fragment key={button}>{content}</Fragment>
          })}

        {supported.length === 0 && (
          <p
            className="text-on-surface-variant m-auto text-sm"
            data-slot="proxy-shortcuts-unavailable"
          >
            {m.settings_system_proxy_capture_state_unavailable()}
          </p>
        )}
      </WidgetContent>
    </Widget>
  )
}

function ProxyShortcutsLive() {
  return <ProxyShortcutsTiles preview={false} />
}

function ProxyShortcutsPreview() {
  return <ProxyShortcutsTiles preview />
}

function ProxyShortcutsConfigForm() {
  const supported = useSupportedShortcuts()
  const { config, disabled, updateConfig } = useWidgetConfigActions(
    WidgetId.ProxyShortcuts,
  )

  const visibleButtons = config.buttons.filter((button) =>
    supported.includes(button),
  )
  const buttonsLabel =
    supported.length > 1 && visibleButtons.length === supported.length
      ? m.dashboard_widget_proxy_shortcuts_config_both()
      : visibleButtons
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
            {proxyShortcutButtons
              .filter(({ value }) => supported.includes(value))
              .map(({ value, label }) => (
                <DropdownMenuCheckboxItem
                  key={value}
                  checked={config.buttons.includes(value)}
                  disabled={
                    disabled ||
                    (config.buttons.includes(value) &&
                      visibleButtons.length === 1)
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
      {visibleButtons.includes('system') && visibleButtons.includes('tun') && (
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
