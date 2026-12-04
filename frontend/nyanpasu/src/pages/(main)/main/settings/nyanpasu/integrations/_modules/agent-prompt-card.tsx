import { m } from '@/paraglide/messages'
import CommandCard from './command-card'

/** For an agent without a one-click row: a prompt that has it link the bundled skill itself. */
export default function AgentPromptCard({ skill }: { skill: string }) {
  return (
    <CommandCard
      data-slot="integrations-agent-prompt"
      title={m.settings_integrations_agent_prompt_title()}
      description={m.settings_integrations_agent_prompt_description()}
      command={m.settings_integrations_agent_prompt({ path: skill })}
      copiedMessage={m.settings_integrations_agent_prompt_copied()}
    />
  )
}
