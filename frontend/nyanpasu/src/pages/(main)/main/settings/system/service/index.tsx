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
import { getServiceSettingsTitle } from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
import { detectRuntime, matchesPlatform } from '@nyanpasu/platform'
import {
  Platform,
  PlatformWindows,
  useMatchesPlatform,
} from '@nyanpasu/platform/react'
import { createFileRoute } from '@tanstack/react-router'
import AutoLaunchSwitch from './_modules/auto-launch-switch'
import DnsCacheButton from './_modules/dns-cache-button'
import { ServiceOperationProvider } from './_modules/service-operation-context'
import SilentLaunchSwitch from './_modules/slient-launch-switch'
import SystemServiceCard from './_modules/system-service-card'
import SystemServiceSwitch from './_modules/system-service-switch'
import UwpToolsButton from './_modules/uwp-tools-button'

export const Route = createFileRoute('/(main)/main/settings/system/service/')({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: () =>
        getServiceSettingsTitle(
          matchesPlatform(detectRuntime().platform, 'mobile'),
        ),
    },
  },
})

const SystemService = () => {
  return (
    <ItemSection data-slot="system-service-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_system_service_ctrl_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ServiceOperationProvider>
        <ItemGroup>
          <SystemServiceCard />

          <SystemServiceSwitch />
        </ItemGroup>
      </ServiceOperationProvider>
    </ItemSection>
  )
}

const SystemLaunch = () => {
  return (
    <ItemSection data-slot="system-launch-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_launch_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <AutoLaunchSwitch />

        <SilentLaunchSwitch />
      </ItemGroup>
    </ItemSection>
  )
}

const SystemTools = () => {
  return (
    <ItemSection data-slot="system-tools-container">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_system_proxy_system_tools_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <DnsCacheButton />

        <PlatformWindows>
          <UwpToolsButton />
        </PlatformWindows>
      </ItemGroup>
    </ItemSection>
  )
}

function RouteComponent() {
  // An Android app has neither auto launch nor a window to hide at startup.
  const isMobileApp = useMatchesPlatform('mobile')

  return (
    <>
      <PageTitle />

      <RequireCapability
        command="status_service"
        fallback={<RestrictedContent />}
      >
        <ReadOnlyScope
          permissions={['system:write']}
          commands={['patch_system_settings']}
        >
          {null}
        </ReadOnlyScope>

        <div className="space-y-4 px-4 pb-4">
          <SystemService />

          {!isMobileApp && (
            <ReadOnlyScope
              permissions={['system:write']}
              commands={['patch_system_settings']}
              banner={false}
            >
              <SystemLaunch />
            </ReadOnlyScope>
          )}

          <Platform when={['windows', 'macos']}>
            <ReadOnlyScope
              permissions={['system:write']}
              commands={['patch_system_settings']}
              banner={false}
            >
              <SystemTools />
            </ReadOnlyScope>
          </Platform>
        </div>
      </RequireCapability>
    </>
  )
}
