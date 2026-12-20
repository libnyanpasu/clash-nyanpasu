import { Badge } from '@nyanpasu/ui/badge'
import { InlineCode } from '@nyanpasu/ui/code-block'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { permits, type HeldPermissions } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { HTTP_COMMANDS } from '@nyanpasu/rpc'
import type { Resource } from '@nyanpasu/rpc/types'
import { ACCESS_LABELS, RESOURCE_LABELS } from './permission-labels'

type HttpCommand = (typeof HTTP_COMMANDS)[number]

/**
 * Every command an HTTP caller holding `held` may call, grouped by the resource its permission
 * names, with that permission and whether it reads or changes something. Commands whose responses
 * may carry credentials, subscription URLs, configuration text or diagnostics are marked. The
 * list is the HTTP one: a token or an anonymous caller reaches the app over HTTP only.
 */
export default function GrantReach({ held }: { held: HeldPermissions }) {
  const reached = HTTP_COMMANDS.filter((command) =>
    permits(
      held,
      `${command.permission.resource}:${command.permission.access}`,
    ),
  )
  const sensitive = reached.filter((command) => command.sensitive).length

  const groups = new Map<Resource, HttpCommand[]>()
  for (const command of reached) {
    const group = groups.get(command.permission.resource) ?? []
    group.push(command)
    groups.set(command.permission.resource, group)
  }

  return (
    <details
      className="bg-surface-container-high rounded-medium px-4 py-3 text-sm"
      data-slot="grant-reach"
    >
      <summary className="cursor-pointer font-medium">
        {m.settings_remote_access_reach_title({
          count: reached.length,
          sensitive,
        })}
      </summary>

      <p className="text-on-surface-variant mt-2">
        {m.settings_remote_access_reach_description()}
      </p>

      <ScrollArea
        fade="vertical"
        fadeSize={20}
        className="mt-1 max-h-72"
        viewportClassName="overscroll-none"
        data-slot="grant-reach-list"
      >
        {[...groups].map(([resource, commands]) => (
          <section
            key={resource}
            className="mt-2 flex flex-col gap-1"
            data-slot="grant-reach-group"
          >
            <h4 className="text-on-surface-variant text-xs font-medium">
              {RESOURCE_LABELS[resource]()}
            </h4>

            <ul className="flex flex-col gap-1">
              {commands.map((command) => (
                <li
                  key={command.name}
                  className="flex flex-wrap items-center gap-1.5"
                  data-slot="grant-reach-command"
                >
                  <InlineCode className="text-xs">{command.name}</InlineCode>

                  <span className="text-on-surface-variant text-xs">
                    {RESOURCE_LABELS[command.permission.resource]()}{' '}
                    {ACCESS_LABELS[command.permission.access]()} ·{' '}
                    {command.effect === 'query'
                      ? m.settings_remote_access_reach_query()
                      : m.settings_remote_access_reach_mutation()}
                  </span>

                  {command.sensitive && (
                    <Badge
                      variant="error"
                      size="sm"
                      shape="rounded"
                      className="px-1.5 py-0.5"
                    >
                      {m.settings_remote_access_reach_sensitive()}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </ScrollArea>
    </details>
  )
}
