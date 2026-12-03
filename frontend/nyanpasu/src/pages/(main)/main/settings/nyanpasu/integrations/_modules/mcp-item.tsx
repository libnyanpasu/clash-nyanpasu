import ScheduleRounded from '~icons/material-symbols/schedule-rounded'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'

/** MCP is planned to be served by the app; until then agents use the skill and the CLI. */
export default function McpItem() {
  return (
    <Item data-slot="integrations-mcp">
      <ItemLeading variant="tonal">
        <ScheduleRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle>MCP</ItemTitle>

        <ItemDescription>
          {m.settings_integrations_mcp_planned()}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}
