import { AnimatePresence } from 'motion/react'
import { useId } from 'react'
import { Switch } from '@nyanpasu/ui/switch'
import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { useDebugPageVisibility } from '../_modules/debug-visibility'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
  SettingsLabel,
} from '../../_modules/settings-card'
import AdvanceToolsSwitch from './_modules/advance-tools-switch'
import BlockTaskViewer from './_modules/block-task-viewer'
import ChangelogPreview from './_modules/changelog-preview'
import ConfigurationStatus from './_modules/configuration-status'
import CrashSimulation from './_modules/crash-simulation'
import { useDebugContext } from './_modules/debug-provider'
import ErrorReportingDebug from './_modules/error-reporting-debug'
import KVStorage from './_modules/kv-storage'
import MockConnectionsSwitch from './_modules/mock-connections-switch'
import MockTrafficSwitch from './_modules/mock-traffic-switch'
import WindowDebug from './_modules/window-debug'

export const Route = createFileRoute('/(main)/main/settings/debug/')({
  component: RouteComponent,
})

const DebugVisibilitySettings = () => {
  const { visible, visibleByDefault, hide } = useDebugPageVisibility()
  const labelId = useId()
  const descriptionId = useId()

  if (visibleByDefault) {
    return null
  }

  return (
    <div data-slot="debug-visibility-container">
      <SettingsLabel>{m.settings_debug_visibility_label()}</SettingsLabel>

      <SettingsGroup>
        <SettingsCard>
          <SettingsCardContent>
            <ItemContainer data-slot="debug-visibility-switch-container">
              <ItemLabel>
                <ItemLabelText id={labelId}>
                  {m.settings_debug_visibility_show_title()}
                </ItemLabelText>
                <ItemLabelDescription id={descriptionId}>
                  {m.settings_debug_visibility_show_description()}
                </ItemLabelDescription>
              </ItemLabel>

              <Switch
                checked={visible}
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                onCheckedChange={(checked) => {
                  if (!checked) {
                    hide()
                  }
                }}
              />
            </ItemContainer>
          </SettingsCardContent>
        </SettingsCard>
      </SettingsGroup>
    </div>
  )
}

const AdvanceToolsSettings = () => {
  const { advanceTools } = useDebugContext()

  return (
    <div data-slot="debug-settings-container">
      <SettingsLabel>Advance Tools</SettingsLabel>

      <SettingsGroup>
        <SettingsCard>
          <SettingsCardContent>
            <AdvanceToolsSwitch />
          </SettingsCardContent>
        </SettingsCard>

        <AnimatePresence initial={false}>
          {advanceTools && (
            <>
              <WindowDebug />

              <ErrorReportingDebug />

              <CrashSimulation />

              <BlockTaskViewer />

              <RequireCapability permission="settings:read">
                <KVStorage />
              </RequireCapability>

              <ChangelogPreview />

              {import.meta.env.DEV && <MockConnectionsSwitch />}
              {import.meta.env.DEV && <MockTrafficSwitch />}
            </>
          )}
        </AnimatePresence>
      </SettingsGroup>
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4">
        <DebugVisibilitySettings />

        <RequireCapability permission="system:read">
          <ConfigurationStatus />
        </RequireCapability>

        <AdvanceToolsSettings />
      </div>
    </>
  )
}
