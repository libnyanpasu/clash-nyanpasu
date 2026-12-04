import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { useInstallCli } from '@nyanpasu/query'
import CliPathCard from './cli-path-card'
import CliQuickstartCard from './cli-quickstart-card'
import CliToolItem from './cli-tool-item'
import LocalSocketSwitch from './local-socket-switch'

/**
 * The command-line tool on this computer: whether it is callable, the switch that lets it connect,
 * and commands to start from.
 */
export default function CliSection() {
  // The row starts the installation and the card below it explains the result.
  const install = useInstallCli()

  return (
    <ItemSection data-slot="integrations-cli-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_integrations_cli_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <div className="flex flex-col gap-2">
        <ItemGroup>
          <CliToolItem install={install} />

          <RequireCapability permission="remote:write">
            <LocalSocketSwitch />
          </RequireCapability>
        </ItemGroup>

        <CliPathCard installation={install.data} />

        <CliQuickstartCard />
      </div>
    </ItemSection>
  )
}
