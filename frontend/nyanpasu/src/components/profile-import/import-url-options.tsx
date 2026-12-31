import TuneRounded from '~icons/material-symbols/tune-rounded'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@nyanpasu/ui/accordion'
import { Input, NumericInput } from '@nyanpasu/ui/input'
import { SwitchItem } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import type { RemoteProfileOptionsPatch_Deserialize } from '@nyanpasu/rpc/types'

export type ImportUrlOptionsDraft = {
  userAgent: string
  updateInterval: number | null
  withProxy: boolean
  selfProxy: boolean
}

export const optionsDraftOf = (
  option: RemoteProfileOptionsPatch_Deserialize | null,
): ImportUrlOptionsDraft => ({
  userAgent: option?.user_agent ?? '',
  updateInterval: option?.update_interval_minutes ?? null,
  withProxy: option?.with_proxy ?? false,
  selfProxy: option?.self_proxy ?? false,
})

/** The patch the draft asks for; `null` when it changes nothing. */
export const optionOf = (
  draft: ImportUrlOptionsDraft,
): RemoteProfileOptionsPatch_Deserialize | null => {
  const userAgent = draft.userAgent.trim()

  if (
    !userAgent &&
    draft.updateInterval == null &&
    !draft.withProxy &&
    !draft.selfProxy
  ) {
    return null
  }

  return {
    user_agent: userAgent || null,
    with_proxy: draft.withProxy,
    self_proxy: draft.selfProxy,
    update_interval_minutes: draft.updateInterval,
  }
}

/** How the link is downloaded, and how often again. Collapsed at first. */
export function ImportUrlAdvancedOptions({
  draft,
  onChange,
}: {
  draft: ImportUrlOptionsDraft
  onChange: (draft: ImportUrlOptionsDraft) => void
}) {
  return (
    // A direct child of the scrolling body must not be squashed.
    <Accordion className="shrink-0" data-slot="import-url-dialog-options">
      <AccordionItem value="advanced">
        <AccordionTrigger type="button">
          <TuneRounded className="size-5 shrink-0" aria-hidden />

          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">
              {m.profile_import_url_advanced_label()}
            </span>

            <span className="text-on-surface-variant text-xs">
              {m.profile_import_url_advanced_hint()}
            </span>
          </span>
        </AccordionTrigger>

        <AccordionContent>
          <Input
            variant="outlined"
            label={m.profile_form_option_user_agent_label()}
            aria-label={m.profile_form_option_user_agent_label()}
            value={draft.userAgent}
            onChange={(event) =>
              onChange({ ...draft, userAgent: event.target.value })
            }
          />

          <div className="space-y-2">
            <NumericInput
              variant="outlined"
              label={m.profile_form_option_update_interval_label()}
              aria-label={m.profile_form_option_update_interval_label()}
              min={1}
              step={1}
              value={draft.updateInterval}
              onChange={(updateInterval) =>
                onChange({ ...draft, updateInterval })
              }
            />

            <p className="text-on-surface-variant px-1 text-xs">
              {m.profile_form_option_update_interval_placeholder()}
            </p>
          </div>

          <SwitchItem
            checked={draft.withProxy}
            onCheckedChange={(withProxy) => onChange({ ...draft, withProxy })}
          >
            <span>{m.profile_with_proxy_label()}</span>
          </SwitchItem>

          <SwitchItem
            checked={draft.selfProxy}
            onCheckedChange={(selfProxy) => onChange({ ...draft, selfProxy })}
          >
            <span>{m.profile_self_proxy_label()}</span>
          </SwitchItem>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  )
}
