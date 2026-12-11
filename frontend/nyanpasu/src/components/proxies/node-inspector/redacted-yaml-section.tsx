import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { CodeBlock } from '@nyanpasu/ui/code-block'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@nyanpasu/ui/collapsible'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { InspectorSection } from './section-primitives'

export type RedactedYamlSectionProps = {
  yaml: string
}

export function RedactedYamlSection({ yaml }: RedactedYamlSectionProps) {
  const [open, setOpen] = useState(false)

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <InspectorSection
        title={m.proxies_node_inspector_section_yaml()}
        data-slot="node-inspector-yaml"
        actions={
          <CollapsibleTrigger asChild>
            <Button
              variant="basic"
              size="xs"
              data-slot="node-inspector-yaml-toggle"
            >
              <span>
                {open
                  ? m.proxies_node_inspector_yaml_toggle_hide()
                  : m.proxies_node_inspector_yaml_toggle_show()}
              </span>

              <ExpandMoreRounded
                className={cn(
                  'size-4 transition-transform duration-200 motion-reduce:transition-none',
                  open && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </Button>
          </CollapsibleTrigger>
        }
      >
        <p className="text-on-surface-variant text-xs leading-5">
          {m.proxies_node_inspector_yaml_hint()}
        </p>

        <CollapsibleContent>
          <CodeBlock
            code={yaml}
            language="yaml"
            copyValue={yaml}
            copyLabel={m.common_copy()}
            copiedLabel={m.proxies_node_action_copied()}
            className="mt-1 select-text"
          />
        </CollapsibleContent>
      </InspectorSection>
    </Collapsible>
  )
}
