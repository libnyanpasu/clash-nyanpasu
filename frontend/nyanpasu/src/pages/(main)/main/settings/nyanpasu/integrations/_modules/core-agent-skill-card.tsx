import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import type { CoreAgentSkill } from '@nyanpasu/rpc/types'
import { Link } from '@tanstack/react-router'
import CommandCard from './command-card'

/**
 * A skill the current core's release ships, which the core updater keeps: the prompt that has an
 * agent link it, or where to get it when the core was installed without it.
 */
export default function CoreAgentSkillCard({
  skill,
  serviceMode,
}: {
  skill: CoreAgentSkill
  serviceMode: boolean
}) {
  const title = m.settings_integrations_core_skill_title({ name: skill.name })

  // Only a core update installs the skill.
  if (!skill.installed) {
    return (
      <Item data-slot="core-agent-skill-card">
        <ItemContent>
          <ItemTitle>{title}</ItemTitle>

          <ItemDescription>
            {m.settings_integrations_core_skill_not_installed()}
          </ItemDescription>
        </ItemContent>

        <ItemTrailing>
          <Button variant="tonal" asChild>
            <Link to="/main/settings/clash/core-manager">
              {m.settings_label_core_manager()}
            </Link>
          </Button>
        </ItemTrailing>
      </Item>
    )
  }

  return (
    <CommandCard
      data-slot="core-agent-skill-card"
      title={title}
      description={m.settings_integrations_core_skill_description()}
      command={m.settings_integrations_core_skill_prompt({ path: skill.dir })}
      copiedMessage={m.settings_integrations_core_skill_prompt_copied()}
    >
      {/* The core then runs as root or SYSTEM, whose controller file the user cannot read. */}
      {serviceMode && (
        <ItemDescription data-slot="core-agent-skill-service-mode">
          {m.settings_integrations_core_skill_service_mode()}
        </ItemDescription>
      )}
    </CommandCard>
  )
}
