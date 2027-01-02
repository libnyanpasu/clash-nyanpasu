import BugReportRounded from '~icons/material-symbols/bug-report-rounded'
import CloudSyncRounded from '~icons/material-symbols/cloud-sync-rounded'
import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import DeployedCodeRounded from '~icons/material-symbols/deployed-code-rounded'
import DesktopWindowsRounded from '~icons/material-symbols/desktop-windows-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import HubRounded from '~icons/material-symbols/hub-rounded'
import KeyboardRounded from '~icons/material-symbols/keyboard-rounded'
import LanRounded from '~icons/material-symbols/lan-rounded'
import LicenseRounded from '~icons/material-symbols/license-rounded'
import PaletteRounded from '~icons/material-symbols/palette-rounded'
import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import ReceiptLongRounded from '~icons/material-symbols/receipt-long-rounded'
import RouterRounded from '~icons/material-symbols/router-rounded'
import StorageRounded from '~icons/material-symbols/storage-rounded'
import SwapHorizRounded from '~icons/material-symbols/swap-horiz-rounded'
import SystemUpdateAltRounded from '~icons/material-symbols/system-update-alt-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import VpnLockRounded from '~icons/material-symbols/vpn-lock-rounded'
import WidgetsRounded from '~icons/material-symbols/widgets-rounded'
import { ComponentProps, ForwardedRef, ReactNode } from 'react'
import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  NavigationListItemTrailing,
  type NavigationListItemColor,
} from '@nyanpasu/ui/navigation-list'
import LogoSvg from '@/assets/image/logo.svg?react'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { FeatureBetaBadge } from '@/components/feature-beta-badge'
import { m } from '@/paraglide/messages'
import { Platform, useMatchesPlatform } from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'
import packageJson from '@root/package.json'
import { Link, useLinkProps } from '@tanstack/react-router'
import { useDebugPageVisibility } from './debug-visibility'

const NyanpasuLogo = () => {
  return (
    <LogoSvg
      className={cn(
        'h-5 w-4 [&_#element]:fill-current',
        // The face must cover the silhouette, or the eyes and mouth disappear
        // into it; it takes the icon's own fill.
        '[&_#bg]:fill-surface-container-high group-data-[active=true]/navigation-list-item:[&_#bg]:fill-primary',
        // The cat's mass sits left of and below its box center (thin ears and
        // tail; its silhouette's centroid is at 44%, 58%), so a geometric
        // center looks off. Shift it toward the centroid's mirror, a little
        // less vertically because the outlined face reads lighter than a fill.
        'translate-x-[6%] -translate-y-[6%]',
      )}
    />
  )
}

function SettingsNavigationItem({
  icon,
  color,
  label,
  description,
  trailing,
  ref,
  ...props
}: ComponentProps<typeof Link> & {
  icon: ReactNode
  color: NavigationListItemColor
  label: string
  description: string
  trailing?: ReactNode
}) {
  // An item stays selected on its child pages, unless the link asks for an
  // exact match because another item lives under its path. The link tells
  // whether it is active from the location being navigated to; `matchRoute`
  // reads the last resolved one until the navigation settles, so the settings
  // opened from another section would render their item unselected first and
  // then fade into the selected colors.
  const linkProps = useLinkProps(
    {
      ...props,
      activeOptions: { ...props.activeOptions, includeSearch: false },
    } as Parameters<typeof useLinkProps>[0],
    ref as ForwardedRef<Element>,
  )
  const isActive = linkProps['aria-current'] === 'page'

  return (
    <NavigationListItem active={isActive} asChild>
      <a {...linkProps}>
        <NavigationListItemIcon color={color}>{icon}</NavigationListItemIcon>

        <NavigationListItemText headline={label} supporting={description} />

        {trailing != null && (
          <NavigationListItemTrailing>{trailing}</NavigationListItemTrailing>
        )}
      </a>
    </NavigationListItem>
  )
}

export default function SettingsNavigate() {
  const { canCall } = useCapabilities()
  const { visible: isDebugVisible } = useDebugPageVisibility()

  // Check concrete command reachability via `canCall` (not just broad
  // resource permissions) so hosts that deny sensitive/system commands over
  // HTTP (e.g. OpenWrt) hide dead entries instead of triggering 403/501s.
  const canOpenService = canCall('status_service')
  // Switching cores needs no remote version list, which a LuCI dialog lacks.
  const canOpenCoreManager =
    canCall('change_clash_core') || canCall('list_core_slots_summary')
  // A router lists only the backups there; its directories are fixed.
  const isDesktop = useMatchesPlatform('desktop')
  const canManageStorage = isDesktop || canCall('list_config_backups')
  const canReadClashConfig = canCall('get_clash_config')
  const canReadControl = canReadClashConfig || canCall('get_clash_info')
  const canReadRuntime = canReadClashConfig && canCall('get_profiles')

  return (
    <NavigationList aria-label={m.settings_navigation()}>
      <NavigationListGroup label={m.settings_group_system()}>
        <SettingsNavigationItem
          to="/main/settings/system/proxy"
          color="blue"
          icon={<VpnLockRounded />}
          label={m.settings_label_proxy()}
          description={m.settings_label_proxy_description()}
        />

        <Platform unless={['mobile', 'openwrt']}>
          {canOpenService && (
            <SettingsNavigationItem
              to="/main/settings/system/service"
              color="green"
              icon={<PowerSettingsNewRounded />}
              label={m.settings_label_service()}
              description={m.settings_label_service_description()}
            />
          )}
        </Platform>
      </NavigationListGroup>

      <NavigationListGroup label={m.settings_group_clash()}>
        {canOpenCoreManager && (
          <SettingsNavigationItem
            to="/main/settings/clash/core-manager"
            color="purple"
            icon={<DeployedCodeRounded />}
            label={m.settings_label_core_manager()}
            description={m.settings_label_core_manager_description()}
          />
        )}

        <SettingsNavigationItem
          to="/main/settings/clash/core"
          color="orange"
          icon={<TuneRounded />}
          label={m.settings_label_core_settings()}
          description={m.settings_label_core_settings_description()}
        />

        {canReadClashConfig && (
          <SettingsNavigationItem
            to="/main/settings/clash/network"
            color="cyan"
            icon={<LanRounded />}
            label={m.settings_label_network()}
            description={m.settings_label_network_description()}
          />
        )}

        {canReadClashConfig && (
          <SettingsNavigationItem
            to="/main/settings/clash/dns"
            color="green"
            icon={<DnsRounded />}
            label={m.settings_label_dns()}
            description={m.settings_label_dns_description()}
          />
        )}

        {canReadControl && (
          <SettingsNavigationItem
            to="/main/settings/clash/control"
            color="blue"
            icon={<SwapHorizRounded />}
            label={m.settings_label_control()}
            description={m.settings_label_control_description()}
          />
        )}

        {canReadRuntime && (
          <SettingsNavigationItem
            to="/main/settings/clash/runtime"
            color="yellow"
            icon={<DataObjectRounded />}
            label={m.settings_label_runtime()}
            description={m.settings_label_runtime_description()}
          />
        )}
      </NavigationListGroup>

      <NavigationListGroup label={m.settings_group_nyanpasu()}>
        <SettingsNavigationItem
          to="/main/settings/nyanpasu/interface"
          color="pink"
          icon={<PaletteRounded />}
          label={m.settings_label_user_interface()}
          description={m.settings_label_user_interface_description()}
        />

        <Platform unless={['mobile', 'openwrt']}>
          <SettingsNavigationItem
            to="/main/settings/nyanpasu/tray"
            color="cyan"
            icon={<DesktopWindowsRounded />}
            label={m.settings_label_tray()}
            description={m.settings_label_tray_description()}
          />

          <SettingsNavigationItem
            to="/main/settings/nyanpasu/widget"
            color="green"
            icon={<WidgetsRounded />}
            label={m.settings_label_widget()}
            description={m.settings_label_widget_description()}
          />

          <SettingsNavigationItem
            to="/main/settings/nyanpasu/shortcuts"
            color="neutral"
            icon={<KeyboardRounded />}
            label={m.settings_nyanpasu_keyboard_shortcuts()}
            description={m.settings_label_shortcuts_description()}
          />
        </Platform>

        <SettingsNavigationItem
          to="/main/settings/nyanpasu/logs"
          color="orange"
          icon={<ReceiptLongRounded />}
          label={m.settings_label_logs()}
          description={m.settings_label_logs_description()}
        />

        <SettingsNavigationItem
          to="/main/settings/nyanpasu/public-ip"
          color="blue"
          icon={<PublicRounded />}
          label={m.settings_label_public_ip()}
          description={m.settings_label_public_ip_description()}
        />

        <Platform unless="openwrt">
          <SettingsNavigationItem
            to="/main/settings/sync"
            color="cyan"
            icon={<CloudSyncRounded />}
            label={m.settings_label_sync()}
            description={m.settings_label_sync_description()}
            trailing={
              <FeatureBetaBadge
                className={cn(
                  'group-data-[active=true]/navigation-list-item:ring-1',
                  'group-data-[active=true]/navigation-list-item:ring-inset',
                  'group-data-[active=true]/navigation-list-item:ring-on-tertiary-container/20',
                )}
              />
            }
          />
        </Platform>

        {canManageStorage && (
          <SettingsNavigationItem
            to="/main/settings/nyanpasu/storage"
            color="purple"
            icon={<StorageRounded />}
            label={m.settings_label_storage()}
            description={m.settings_label_storage_description()}
          />
        )}

        <Platform unless="mobile">
          <RequireCapability command="set_remote_access">
            <SettingsNavigationItem
              to="/main/settings/nyanpasu/remote-access"
              color="green"
              icon={<RouterRounded />}
              label={m.settings_label_remote_access()}
              description={m.settings_label_remote_access_description()}
            />
          </RequireCapability>
        </Platform>

        <Platform when={['desktop', 'browser']}>
          <SettingsNavigationItem
            to="/main/settings/nyanpasu/integrations"
            color="blue"
            icon={<HubRounded />}
            label={m.settings_label_integrations()}
            description={m.settings_label_integrations_description()}
          />
        </Platform>
      </NavigationListGroup>

      <NavigationListGroup label={m.settings_group_about()}>
        <SettingsNavigationItem
          to="/main/settings/about"
          activeOptions={{ exact: true }}
          color="neutral"
          icon={<NyanpasuLogo />}
          label="Clash Nyanpasu"
          description={m.settings_label_about_version({
            version: packageJson.version,
          })}
        />

        <Platform unless="openwrt">
          <SettingsNavigationItem
            to="/main/settings/about/updates"
            color="purple"
            icon={<SystemUpdateAltRounded />}
            label={m.settings_label_updates()}
            description={m.settings_label_updates_description()}
          />
        </Platform>

        {isDebugVisible && (
          <SettingsNavigationItem
            to="/main/settings/about/developer-debug"
            color="red"
            icon={<BugReportRounded />}
            label={m.settings_label_developer_options()}
            description={m.settings_label_developer_options_description()}
          />
        )}

        <SettingsNavigationItem
          to="/main/settings/about/credits"
          color="yellow"
          icon={<LicenseRounded />}
          label={m.settings_label_licenses()}
          description={m.settings_label_licenses_description()}
        />
      </NavigationListGroup>
    </NavigationList>
  )
}
