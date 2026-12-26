import RouterRounded from '~icons/material-symbols/router-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSplitSwitch,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { reportSettingFailure } from '@/utils/setting-failure'
import { useLockFn } from '@nyanpasu/hooks'
import {
  Platform,
  PlatformDesktop,
  PlatformLinux,
} from '@nyanpasu/platform/react'
import {
  useNetworkAutomation,
  useSetting,
  useSystemSetting,
} from '@nyanpasu/query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import CaptureTileGrid from './_modules/capture-tile-grid'
import CurrentSystemProxy from './_modules/current-system-proxy'
import ProxyModeSelector from './_modules/proxy-mode-selector'
import SystemProxyTile from './_modules/system-proxy-tile'
import TransparentProxyDiagnostics from './_modules/transparent-proxy-diagnostics'
import TransparentProxyTile from './_modules/transparent-proxy-tile'
import TunModeTile from './_modules/tun-mode-tile'

export const Route = createFileRoute('/(main)/main/settings/system/proxy/')({
  component: RouteComponent,
})

const ProxyCapture = () => {
  return (
    <ItemSection data-slot="proxy-capture-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_capture_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ReadOnlyScope permissions={['system:write']}>
        <ItemGroup>
          <CaptureTileGrid>
            <SystemProxyTile />

            <TunModeTile />

            <PlatformLinux>
              <TransparentProxyTile />
            </PlatformLinux>
          </CaptureTileGrid>
        </ItemGroup>
      </ReadOnlyScope>
    </ItemSection>
  )
}

const ProxyRouting = () => {
  return (
    <ItemSection data-slot="proxy-mode-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_proxy_mode_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ProxyModeSelector />
    </ItemSection>
  )
}

const ProxyGuardEntry = () => {
  const proxyGuard = useSystemSetting('enable_proxy_guard')
  const { value: interval } = useSetting('proxy_guard_interval')

  const enabled = Boolean(proxyGuard.value)
  const description = enabled
    ? `${m.common_enabled()} · ${m.settings_system_proxy_proxy_guard_entry_interval({ interval: interval || 1 })}`
    : m.common_disabled()

  const handleToggle = useLockFn(async (next: boolean) => {
    try {
      await proxyGuard.upsert(next)
    } catch (error) {
      reportSettingFailure(error)
    }
  })

  return (
    <ItemSection data-slot="proxy-guard-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_proxy_guard_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ReadOnlyScope permissions={['system:write']} banner={false}>
        <ItemGroup>
          <ItemSplitSwitch
            leading={<ShieldRounded />}
            title={m.settings_system_proxy_proxy_guard_switch_label()}
            description={description}
            checked={enabled}
            onCheckedChange={handleToggle}
            loading={proxyGuard.isPending}
            actionAsChild
            data-slot="proxy-guard-entry"
          >
            <Link to="/main/settings/system/proxy/guard" />
          </ItemSplitSwitch>
        </ItemGroup>
      </ReadOnlyScope>
    </ItemSection>
  )
}

const NetworkRulesEntry = () => {
  const { policy, save, isPending } = useNetworkAutomation()

  const enabled = Boolean(policy?.enabled)
  const ruleCount = policy?.rules?.length ?? 0

  const description = enabled
    ? `${m.common_enabled()} · ${m.settings_system_proxy_network_automation_entry_rules({ count: ruleCount })}`
    : m.common_disabled()

  const handleToggle = useLockFn(async (next: boolean) => {
    if (!policy) {
      return
    }

    try {
      await save({ ...policy, enabled: next })
    } catch (error) {
      reportSettingFailure(error)
    }
  })

  return (
    <ItemSection data-slot="network-automation-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_network_automation_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ReadOnlyScope permissions={['system:write']} banner={false}>
        <ItemGroup>
          <ItemSplitSwitch
            leading={<RouterRounded />}
            title={m.settings_system_proxy_network_automation_switch_label()}
            description={description}
            checked={enabled}
            onCheckedChange={handleToggle}
            loading={isPending}
            actionAsChild
            data-slot="network-automation-entry"
          >
            <Link to="/main/settings/system/proxy/network-rules" />
          </ItemSplitSwitch>
        </ItemGroup>
      </ReadOnlyScope>
    </ItemSection>
  )
}

const CurrentProxy = () => {
  return (
    <ItemSection data-slot="current-system-proxy-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_current_system_proxy_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <SettingsCard>
          <SettingsCardContent>
            <CurrentSystemProxy />
          </SettingsCardContent>
        </SettingsCard>
      </ItemGroup>
    </ItemSection>
  )
}

const TransparentProxyStatus = () => {
  return (
    <ItemGroup data-slot="transparent-proxy-diagnostics-container">
      <SettingsCard>
        <SettingsCardContent>
          <TransparentProxyDiagnostics />
        </SettingsCardContent>
      </SettingsCard>
    </ItemGroup>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4">
        <Platform unless="openwrt">
          <ProxyCapture />
        </Platform>

        <ProxyRouting />

        <Platform unless={['mobile', 'openwrt']}>
          <RequireCapability command="patch_system_settings">
            <ProxyGuardEntry />
          </RequireCapability>
        </Platform>

        <PlatformDesktop>
          <NetworkRulesEntry />
        </PlatformDesktop>

        <Platform unless={['mobile', 'openwrt']}>
          <RequireCapability command="get_sys_proxy">
            <CurrentProxy />
          </RequireCapability>
        </Platform>

        <PlatformLinux>
          <RequireCapability command="get_transparent_proxy_diagnostics">
            <TransparentProxyStatus />
          </RequireCapability>
        </PlatformLinux>
      </div>
    </>
  )
}
