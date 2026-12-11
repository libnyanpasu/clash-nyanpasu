import { Badge } from '@nyanpasu/ui/badge'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import {
  InspectorSection,
  inspectorSubCardVariants,
} from './section-primitives'
import { DIAGNOSTIC_PROBE_SLOTS } from './types'

export function DiagnosticsSection() {
  return (
    <InspectorSection
      title={m.proxies_node_inspector_section_diagnostics()}
      data-slot="node-inspector-diagnostics"
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {DIAGNOSTIC_PROBE_SLOTS.map((slot) => {
          const Icon = slot.icon

          return (
            <div
              key={slot.id}
              className={cn(
                inspectorSubCardVariants(),
                'justify-between gap-2.5',
              )}
              data-slot="node-inspector-diagnostic-slot"
              data-probe-kind={slot.probeKind}
              data-probe-status={slot.status}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="bg-surface-container-high text-on-surface-variant inline-flex size-8 shrink-0 items-center justify-center rounded-full">
                  <Icon className="size-4" aria-hidden="true" />
                </span>

                <Badge variant="outline" size="sm">
                  {m.proxies_node_inspector_diagnostics_coming_soon()}
                </Badge>
              </div>

              <div className="flex flex-col gap-1">
                <div className="text-on-surface text-xs font-medium">
                  {slot.title()}
                </div>

                <p className="text-on-surface-variant text-[11px] leading-4">
                  {slot.description()}
                </p>
              </div>
            </div>
          )
        })}
      </div>
    </InspectorSection>
  )
}
