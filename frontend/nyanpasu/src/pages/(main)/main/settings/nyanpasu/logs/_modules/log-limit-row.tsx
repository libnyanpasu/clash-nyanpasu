import { useId } from 'react'
import {
  InputSelect,
  InputSelectContent,
  InputSelectControl,
  InputSelectError,
  InputSelectOption,
} from '@nyanpasu/ui/input-select'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { useToast } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'

interface LogLimitRowProps {
  label: string
  description?: string
  value: number
  defaultValue: number
  unit?: string
  presets: readonly number[]
  min: number
  max: number
  disabled: boolean
  onCommit: (value: number) => void
}

export function LogLimitRow({
  label,
  description,
  value,
  defaultValue,
  unit,
  presets,
  min,
  max,
  disabled,
  onCommit,
}: LogLimitRowProps) {
  const toast = useToast()
  const descriptionId = useId()

  const format = (n: number) => (unit ? `${n} ${unit}` : String(n))
  const formatError = () =>
    m.settings_logs_range_error({ min, max: format(max) })
  const handleRevert = (reason: string) => {
    toast.show({
      key: 'log-limit-reverted',
      message: m.settings_logs_reverted({ value: format(value), reason }),
      duration: 'short',
    })
  }

  const presetBadge = (preset: number) => {
    if (preset < min) return m.settings_logs_below_min()
    if (preset === defaultValue) return m.settings_logs_default()
  }

  return (
    <InputSelect
      variant="chip"
      value={value}
      onValueChange={onCommit}
      disabled={disabled}
      rule={{ kind: 'integer', min, max }}
      unit={unit}
      formatError={formatError}
      onRevertInvalid={handleRevert}
    >
      <Item data-slot="log-limit-row" className="flex-col items-stretch gap-2">
        <div className="flex items-center gap-4">
          <ItemContent>
            <ItemTitle className="wrap-anywhere">{label}</ItemTitle>
            {description && (
              <ItemDescription id={descriptionId}>
                {description}
              </ItemDescription>
            )}
          </ItemContent>
          <ItemTrailing>
            <InputSelectControl
              aria-label={label}
              aria-describedby={description ? descriptionId : undefined}
              toggleLabel={m.settings_logs_presets({ label })}
            />
          </ItemTrailing>
        </div>
        <InputSelectError />
      </Item>
      <InputSelectContent
        renderCustomAction={(formatted) =>
          m.settings_logs_use_value({ value: formatted })
        }
      >
        {presets.map((preset) => (
          <InputSelectOption
            key={preset}
            value={preset}
            disabled={preset < min}
            badge={presetBadge(preset)}
          />
        ))}
      </InputSelectContent>
    </InputSelect>
  )
}
