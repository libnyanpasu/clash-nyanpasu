import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import CommandCard from './command-card'
import McpItem from './mcp-item'

const INSTALL_SKILL = 'nyanpasu-cli skill install --agent claude'

/**
 * In the WebUI, the agents run on the visitor's device: the command that installs the skill there,
 * and where MCP stands. Nothing here writes to the host.
 */
export default function ManualSkillSection() {
  return (
    <ItemSection data-slot="integrations-manual-skill-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_integrations_agent_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <div className="flex flex-col gap-2">
        <ItemGroup>
          <CommandCard
            data-slot="integrations-manual-skill-card"
            title={m.settings_integrations_manual_skill_title()}
            description={m.settings_integrations_manual_skill_description()}
            command={INSTALL_SKILL}
            copiedMessage={m.settings_integrations_cli_copied()}
          />
        </ItemGroup>

        <ItemGroup>
          <McpItem />
        </ItemGroup>
      </div>
    </ItemSection>
  )
}
