import { ItemContent, ItemTitle, ItemTrailing } from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import type { ThemeOptions } from '@/components/providers/theme-provider'
import { m } from '@/paraglide/messages'
import type { ThemeSpecVersion } from '@nyanpasu/theme'
import { ThemeSection } from './theme-section'

const CONTRAST_OPTIONS = [
  { value: -1, label: m.settings_user_interface_theme_contrast_reduced },
  { value: 0, label: m.settings_user_interface_theme_contrast_standard },
  { value: 0.5, label: m.settings_user_interface_theme_contrast_medium },
  { value: 1, label: m.settings_user_interface_theme_contrast_high },
] as const

const SPEC_OPTIONS: readonly {
  value: ThemeSpecVersion
  label: () => string
  summary: () => string
}[] = [
  {
    value: '2025',
    label: m.settings_user_interface_theme_spec_2025,
    summary: m.settings_user_interface_theme_spec_2025_summary,
  },
  {
    value: '2021',
    label: m.settings_user_interface_theme_spec_2021,
    summary: m.settings_user_interface_theme_spec_2021_summary,
  },
]

export function ThemeContrastSection({
  className,
  draft,
  onContrastLevelChange,
  onSpecVersionChange,
}: {
  className?: string
  draft: ThemeOptions
  onContrastLevelChange: (contrastLevel: number) => void
  onSpecVersionChange: (specVersion: ThemeSpecVersion) => void
}) {
  const spec = SPEC_OPTIONS.find((option) => option.value === draft.specVersion)

  return (
    <ThemeSection
      data-slot="theme-contrast-section"
      className={className}
      title={m.settings_user_interface_theme_contrast_title()}
      description={m.settings_user_interface_theme_contrast_description()}
    >
      <div data-slot="theme-contrast-level" className="flex items-center gap-4">
        <ItemContent>
          <ItemTitle>
            {m.settings_user_interface_theme_contrast_label()}
          </ItemTitle>
        </ItemContent>

        <ItemTrailing>
          <Select
            variant="chip"
            value={String(draft.contrastLevel)}
            onValueChange={(next) => onContrastLevelChange(Number(next))}
          >
            <SelectTrigger
              aria-label={m.settings_user_interface_theme_contrast_label()}
            >
              <SelectValue />
            </SelectTrigger>

            <SelectContent>
              {CONTRAST_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={String(option.value)}>
                  {option.label()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ItemTrailing>
      </div>

      <div data-slot="theme-spec-version" className="flex flex-col gap-2">
        <div className="flex items-center gap-4">
          <ItemContent>
            <ItemTitle>
              {m.settings_user_interface_theme_spec_label()}
            </ItemTitle>
          </ItemContent>

          <ItemTrailing>
            <Select
              variant="chip"
              value={draft.specVersion}
              onValueChange={(next) =>
                onSpecVersionChange(next as ThemeSpecVersion)
              }
            >
              <SelectTrigger
                aria-label={m.settings_user_interface_theme_spec_label()}
              >
                <SelectValue />
              </SelectTrigger>

              <SelectContent>
                {SPEC_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ItemTrailing>
        </div>

        {spec && (
          <p className="text-on-surface-variant text-xs leading-5">
            {spec.summary()}
          </p>
        )}
      </div>
    </ThemeSection>
  )
}
