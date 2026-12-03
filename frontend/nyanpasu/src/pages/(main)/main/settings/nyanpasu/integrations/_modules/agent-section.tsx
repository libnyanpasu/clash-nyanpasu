import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { RequireCapability } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import {
  useCliIntegration,
  useCoreAgentSkills,
  useSetting,
} from '@nyanpasu/query'
import AgentPromptCard from './agent-prompt-card'
import AgentSkillItem from './agent-skill-item'
import CoreAgentSkillCard from './core-agent-skill-card'
import McpItem from './mcp-item'

function AgentSkillList({
  integration,
}: {
  integration: ReturnType<typeof useCliIntegration>
}) {
  if (integration.error) {
    return (
      <Item data-slot="integrations-agent-error">
        <ItemContent>
          <ItemDescription className="text-error" role="alert">
            {m.settings_integrations_agent_check_failed({
              error: formatError(integration.error),
            })}
          </ItemDescription>
        </ItemContent>
      </Item>
    )
  }

  if (!integration.data) {
    return (
      <Item data-slot="integrations-agent-loading">
        <ItemContent>
          <ItemDescription>
            {m.settings_integrations_cli_checking()}
          </ItemDescription>
        </ItemContent>
      </Item>
    )
  }

  return integration.data.skill.agents.map((report) => (
    <AgentSkillItem key={report.agent} report={report} />
  ))
}

/** The skills the current core ships; nothing is shown for a core without one. */
function CoreAgentSkills() {
  const { value: currentCore } = useSetting('core')
  const { value: serviceMode } = useSetting('enable_service_mode')
  const { data: skills, error } = useCoreAgentSkills(currentCore)

  if (error) {
    return (
      <p className="text-error px-2 text-sm" role="alert">
        {m.settings_integrations_core_skill_failed({
          error: formatError(error),
        })}
      </p>
    )
  }

  return skills?.map((skill) => (
    <ItemGroup key={skill.name}>
      <CoreAgentSkillCard skill={skill} serviceMode={!!serviceMode} />
    </ItemGroup>
  ))
}

/** Installed skills still need the local socket: an agent's CLI connects through it. */
function ConnectionOffHint() {
  const { value: remoteAccess } = useSetting('remote_access')

  if (remoteAccess == null || remoteAccess.local_socket?.enabled) {
    return null
  }

  return (
    <p
      className="text-warn px-2 text-sm"
      data-slot="integrations-agent-connection-off"
      role="note"
    >
      {m.settings_integrations_agent_connection_off()}
    </p>
  )
}

/**
 * The bundled skill that lets AI agents run `nyanpasu-cli`: one row per agent folder, a prompt for
 * other agents, the current core's own skills, and where MCP stands.
 */
export default function AgentSection() {
  const integration = useCliIntegration()

  return (
    <ItemSection data-slot="integrations-agent-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_integrations_agent_label()}
        </ItemSectionTitle>

        <ItemSectionDescription>
          {m.settings_integrations_agent_description()}
        </ItemSectionDescription>
      </ItemSectionHeader>

      <div className="flex flex-col gap-2">
        <ItemGroup>
          <AgentSkillList integration={integration} />
        </ItemGroup>

        {integration.data && (
          <ItemGroup>
            <AgentPromptCard skill={integration.data.skill.skill} />
          </ItemGroup>
        )}

        <CoreAgentSkills />

        <ItemGroup>
          <McpItem />
        </ItemGroup>

        <RequireCapability permission="settings:read">
          <ConnectionOffHint />
        </RequireCapability>
      </div>
    </ItemSection>
  )
}
