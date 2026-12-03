import CheckRounded from '~icons/material-symbols/check-rounded'
import type { ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useInstallAgentSkill } from '@nyanpasu/query'
import type { AgentSkillReport, SkillAgent } from '@nyanpasu/rpc/types'

/** How each agent is shown; Claude Code and Codex are product names and stay untranslated. */
const AGENTS: Record<
  SkillAgent,
  { title: () => string; initials: string; folder: string }
> = {
  claude: {
    title: () => 'Claude Code',
    initials: 'CC',
    folder: '~/.claude/skills',
  },
  codex: { title: () => 'Codex', initials: 'CX', folder: '~/.codex/skills' },
  agents: {
    title: () => m.settings_integrations_agent_others(),
    initials: 'AG',
    folder: '~/.agents/skills',
  },
}

function AgentRow({
  agent,
  description,
  children,
}: {
  agent: SkillAgent
  description: ReactNode
  children?: ReactNode
}) {
  const { title, initials } = AGENTS[agent]

  return (
    <Item data-slot="integrations-agent-skill" data-agent={agent}>
      <ItemLeading variant="tonal">
        <span className="text-xs font-medium">{initials}</span>
      </ItemLeading>

      <ItemContent>
        <ItemTitle>{title()}</ItemTitle>

        <ItemDescription className="wrap-anywhere select-text">
          {description}
        </ItemDescription>
      </ItemContent>

      {children != null && <ItemTrailing>{children}</ItemTrailing>}
    </Item>
  )
}

/**
 * One agent's skill folder: what it holds, and the one action that fixes it. A link to another
 * folder is replaced only by the explicit repair, and a folder the tool did not place is never
 * touched.
 */
export default function AgentSkillItem({
  report,
}: {
  report: AgentSkillReport
}) {
  const install = useInstallAgentSkill()
  const canWrite = useCapabilities().hasPermission('system:write')
  const { agent, state } = report
  const force = state === 'linked_elsewhere'

  const action = (label: string) => (
    <Button
      variant="tonal"
      disabled={!canWrite}
      loading={install.isPending}
      onClick={() =>
        install.mutate(
          { agent, force },
          {
            onSuccess: () =>
              message(
                m.settings_integrations_agent_installed_message({
                  agent: AGENTS[agent].title(),
                }),
                { title: 'Success', kind: 'info' },
              ),
          },
        )
      }
    >
      {label}
    </Button>
  )

  if (install.error) {
    return (
      <AgentRow
        agent={agent}
        description={
          <span className="text-error" role="alert">
            {m.settings_integrations_agent_failed({
              error: formatError(install.error),
            })}
          </span>
        }
      >
        {action(m.settings_integrations_agent_retry())}
      </AgentRow>
    )
  }

  if (state === 'linked' || state === 'copy_current') {
    return (
      <AgentRow
        agent={agent}
        description={
          state === 'linked'
            ? m.settings_integrations_agent_linked()
            : m.settings_integrations_agent_copy_current()
        }
      >
        <span role="img" aria-label={m.settings_integrations_agent_installed()}>
          <CheckRounded className="text-primary size-6" />
        </span>
      </AgentRow>
    )
  }

  if (state === 'copy_stale') {
    return (
      <AgentRow
        agent={agent}
        description={m.settings_integrations_agent_copy_stale()}
      >
        {action(m.settings_integrations_agent_refresh())}
      </AgentRow>
    )
  }

  if (state === 'dangling') {
    return (
      <AgentRow
        agent={agent}
        description={m.settings_integrations_agent_dangling()}
      >
        {action(m.settings_integrations_agent_repair())}
      </AgentRow>
    )
  }

  if (state === 'linked_elsewhere') {
    return (
      <AgentRow
        agent={agent}
        description={m.settings_integrations_agent_linked_elsewhere({
          target: report.target ?? '',
        })}
      >
        {action(m.settings_integrations_agent_repair())}
      </AgentRow>
    )
  }

  if (state === 'conflict') {
    return (
      <AgentRow
        agent={agent}
        description={m.settings_integrations_agent_conflict({
          directory: report.directory,
        })}
      />
    )
  }

  return (
    <AgentRow
      agent={agent}
      description={m.settings_integrations_agent_not_installed({
        folder: AGENTS[agent].folder,
      })}
    >
      {action(m.settings_integrations_agent_install())}
    </AgentRow>
  )
}
