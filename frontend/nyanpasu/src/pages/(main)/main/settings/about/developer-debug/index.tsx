import { useEffect, useState } from 'react'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSwitch,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { useDebugPageVisibility } from '../../_modules/debug-visibility'
import ActivityDebug from './_modules/activity-debug'
import BlockTaskViewer from './_modules/block-task-viewer'
import ChangelogPreview from './_modules/changelog-preview'
import ConfigurationStatus from './_modules/configuration-status'
import CrashSimulation from './_modules/crash-simulation'
import ErrorReportingDebug from './_modules/error-reporting-debug'
import KVStorage from './_modules/kv-storage'
import LogoEasterEggPreview from './_modules/logo-easter-egg-preview'
import MockConnectionsSwitch from './_modules/mock-connections-switch'
import MockTrafficSwitch from './_modules/mock-traffic-switch'
import WindowDebug from './_modules/window-debug'

export const Route = createFileRoute(
  '/(main)/main/settings/about/developer-debug/',
)({
  component: RouteComponent,
})

function RouteComponent() {
  const { visible, unlock, hide } = useDebugPageVisibility()
  const [enabled, setEnabled] = useState(visible)

  useEffect(() => {
    if (visible) {
      setEnabled(true)
    }
  }, [visible])

  const handleCheckedChange = (checked: boolean) => {
    setEnabled(checked)

    if (checked) {
      unlock()
    } else {
      hide()
    }
  }

  return (
    <>
      <PageTitle />

      <div className="px-4 pb-4">
        <div
          data-slot="developer-debug-sticky-switch"
          // Below the sticky page header (h-16), which it would cover at top-0.
          className="bg-surface/90 sticky top-[calc(4rem+var(--safe-area-top,0px))] z-10 pt-1 pb-3 backdrop-blur-md"
        >
          <ItemGroup>
            <ItemSwitch
              title={m.settings_developer_options_enable_title()}
              checked={enabled}
              onCheckedChange={handleCheckedChange}
            />
          </ItemGroup>
        </div>

        <fieldset
          disabled={!enabled}
          aria-disabled={enabled ? undefined : 'true'}
          data-slot="developer-debug-disabled-scope"
          className={
            enabled
              ? 'space-y-4 transition-opacity duration-150'
              : 'pointer-events-none space-y-4 opacity-38 transition-opacity duration-150 select-none'
          }
        >
          <ActivityDebug />

          <RequireCapability permission="system:read">
            <ConfigurationStatus />
          </RequireCapability>

          <WindowDebug />

          <RequireCapability command="set_logo_easter_egg_preview">
            <LogoEasterEggPreview />
          </RequireCapability>

          <ErrorReportingDebug />

          <CrashSimulation />

          <BlockTaskViewer />

          <RequireCapability permission="settings:read">
            <KVStorage />
          </RequireCapability>

          <ChangelogPreview />

          {import.meta.env.DEV && (
            <ItemSection data-slot="developer-debug-mock-data-section">
              <ItemSectionHeader>
                <ItemSectionTitle>Mock Data</ItemSectionTitle>
              </ItemSectionHeader>

              <ItemGroup>
                <MockConnectionsSwitch />

                <MockTrafficSwitch />
              </ItemGroup>
            </ItemSection>
          )}
        </fieldset>
      </div>
    </>
  )
}
