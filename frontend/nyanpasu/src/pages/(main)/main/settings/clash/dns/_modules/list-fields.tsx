import AddRounded from '~icons/material-symbols/add-rounded'
import DeleteRounded from '~icons/material-symbols/delete-rounded'
import { Button } from '@nyanpasu/ui/button'
import { Field, FieldError } from '@nyanpasu/ui/field'
import { Input } from '@nyanpasu/ui/input'
import { m } from '@/paraglide/messages'
import {
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
} from '../../../../_modules/settings-card'
import {
  duplicateRowIds,
  parseOneOrMany,
  type MappingRow,
} from './mapping-rows'

/**
 * An ordered list of strings, one input per entry. Order matters for upstream
 * servers, so entries are edited in place rather than sorted.
 */
export function StringListField({
  label,
  description,
  values,
  placeholder,
  onChange,
}: {
  label: string
  description?: string
  values: string[]
  placeholder?: string
  onChange: (values: string[]) => void
}) {
  const setAt = (index: number, value: string) =>
    onChange(values.map((item, current) => (current === index ? value : item)))

  return (
    <div className="flex flex-col gap-2" data-slot="string-list-field">
      <ItemLabel>
        <ItemLabelText>{label}</ItemLabelText>

        {description && (
          <ItemLabelDescription>{description}</ItemLabelDescription>
        )}
      </ItemLabel>

      {values.map((value, index) => (
        <div
          className="flex items-center gap-2"
          data-slot="string-list-field-row"
          // Entries may repeat while being typed, so the position is the
          // identity.
          key={index}
        >
          <Input
            className="flex-1"
            value={value}
            placeholder={placeholder}
            onChange={(event) => setAt(index, event.target.value)}
          />

          <Button
            icon
            aria-label={m.settings_clash_dns_remove_entry()}
            onClick={() =>
              onChange(values.filter((_, current) => current !== index))
            }
          >
            <DeleteRounded className="size-5" />
          </Button>
        </div>
      ))}

      <Button
        className="flex items-center gap-1 self-start px-4"
        variant="stroked"
        onClick={() => onChange([...values, ''])}
      >
        <AddRounded className="size-5" />
        <span>{m.settings_clash_dns_add_entry()}</span>
      </Button>
    </div>
  )
}

/**
 * An ordered `key: value` mapping whose values are one entry or a
 * comma-separated list, such as `nameserver-policy` and `hosts`.
 */
export function MappingField({
  label,
  description,
  rows,
  keyPlaceholder,
  valuePlaceholder,
  onChange,
}: {
  label: string
  description?: string
  rows: MappingRow[]
  keyPlaceholder: string
  valuePlaceholder: string
  onChange: (rows: MappingRow[]) => void
}) {
  const duplicates = duplicateRowIds(rows)

  const setRow = (id: number, patch: Partial<MappingRow>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)))

  // A mapping cannot hold two equal keys, so each new row starts with an unused
  // name the user replaces.
  const addRow = () => {
    const names = new Set(rows.map((row) => row.key.trim()))
    let number = rows.length + 1

    while (names.has(`new-${number}`)) {
      number += 1
    }

    onChange([
      ...rows,
      {
        id: Math.max(-1, ...rows.map((row) => row.id)) + 1,
        key: `new-${number}`,
        value: '',
        text: '',
      },
    ])
  }

  return (
    <div className="flex flex-col gap-2" data-slot="mapping-field">
      <ItemLabel>
        <ItemLabelText>{label}</ItemLabelText>

        {description && (
          <ItemLabelDescription>{description}</ItemLabelDescription>
        )}
      </ItemLabel>

      {rows.map((row) => {
        const duplicate = duplicates.has(row.id)

        return (
          <Field key={row.id} invalid={duplicate}>
            <div
              className="flex items-center gap-2"
              data-slot="mapping-field-row"
            >
              <Input
                className="flex-1"
                value={row.key}
                placeholder={keyPlaceholder}
                onChange={(event) =>
                  setRow(row.id, { key: event.target.value })
                }
              />

              <Input
                className="flex-1"
                // Only the name is wrong.
                aria-invalid={false}
                value={row.text}
                placeholder={valuePlaceholder}
                onChange={(event) =>
                  setRow(row.id, {
                    text: event.target.value,
                    value: parseOneOrMany(event.target.value),
                  })
                }
              />

              <Button
                icon
                aria-label={m.settings_clash_dns_remove_entry()}
                onClick={() =>
                  onChange(rows.filter((current) => current.id !== row.id))
                }
              >
                <DeleteRounded className="size-5" />
              </Button>
            </div>

            <FieldError
              message={
                duplicate ? m.settings_clash_dns_duplicate_entry() : null
              }
            />
          </Field>
        )
      })}

      <Button
        className="flex items-center gap-1 self-start px-4"
        variant="stroked"
        onClick={addRow}
      >
        <AddRounded className="size-5" />
        <span>{m.settings_clash_dns_add_entry()}</span>
      </Button>
    </div>
  )
}
