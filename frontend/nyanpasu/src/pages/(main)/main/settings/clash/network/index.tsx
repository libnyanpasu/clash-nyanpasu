import LanRounded from '~icons/material-symbols/lan-rounded'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { PlatformLinux } from '@nyanpasu/platform/react'
import { createFileRoute } from '@tanstack/react-router'
import ManagedGuardFieldSelector from '../_modules/managed-guard-field-selector'
import { SettingsLinkRow } from '../../_modules/settings-link-row'
import AllowLanSwitch from './_modules/allow-lan-switch'
import MipsCongestionControllerSelector from './_modules/mips-congestion-controller-selector'
import {
  MixedPortConfig,
  OptionalPortConfig,
} from './_modules/proxy-port-config'
import TransparentProxyConfigSettings from './_modules/transparent-proxy-config'
import TunStackSelector from './_modules/tun-stack-selector'

export const Route = createFileRoute('/(main)/main/settings/clash/network/')({
  component: RouteComponent,
})

const PortSettings = () => {
  return (
    <ItemSection data-slot="port-settings-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_clash_settings_port_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <MixedPortConfig />

        <OptionalPortConfig field="socks_port" />

        <OptionalPortConfig field="http_port" />
      </ItemGroup>
    </ItemSection>
  )
}

const LanSettings = () => {
  return (
    <ItemSection data-slot="lan-settings-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_clash_network_lan_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <AllowLanSwitch />

        <RequireCapability permission="remote:read">
          <SettingsLinkRow
            to="/main/settings/clash/network/lan-addresses"
            leading={<LanRounded className="size-6" />}
            title={m.settings_clash_settings_allow_lan_addresses_button()}
            description={m.settings_clash_settings_allow_lan_addresses_description()}
            data-slot="allow-lan-addresses-entry"
          />
        </RequireCapability>

        <ManagedGuardFieldSelector field="ipv6" />
      </ItemGroup>
    </ItemSection>
  )
}

const TunSettings = () => {
  return (
    <ItemSection data-slot="tun-settings-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_tun_mode_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <TunStackSelector />

        <MipsCongestionControllerSelector />
      </ItemGroup>
    </ItemSection>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <RequireCapability
        command="get_clash_config"
        fallback={<RestrictedContent />}
      >
        <ReadOnlyScope
          permissions={['settings:write', 'system:write']}
          commands={['patch_clash_system_config']}
        >
          <div className="space-y-4 px-4 pb-4">
            <PortSettings />

            <PlatformLinux>
              <TransparentProxyConfigSettings />
            </PlatformLinux>

            <LanSettings />

            <TunSettings />
          </div>
        </ReadOnlyScope>
      </RequireCapability>
    </>
  )
}
