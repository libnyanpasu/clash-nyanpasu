import AddRounded from '~icons/material-symbols/add-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import { useState, type KeyboardEvent } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Checkbox } from '@nyanpasu/ui/checkbox'
import { Input, PasswordInput, Textarea } from '@nyanpasu/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import type { ScriptOptionField_Serialize, Value } from '@nyanpasu/rpc/types'
import {
  groupScriptOptionFields,
  isScriptOptionVisible,
  resolveOptionVisibilityContext,
  type ScriptOptionDraftValues,
  type ScriptOptionValidationIssue,
} from './script-options-utils'

export interface ScriptOptionsFormProps {
  fields: readonly ScriptOptionField_Serialize[]
  values: ScriptOptionDraftValues
  rawNumberInputs?: Readonly<Record<string, string>>
  errors?: Readonly<Record<string, ScriptOptionValidationIssue>>
  disabled?: boolean
  onFieldChange: (key: string, nextValue: Value | undefined) => void
  onRawNumberInputChange?: (key: string, nextRaw: string | undefined) => void
}

function formatOptionValidationIssue(
  issue: ScriptOptionValidationIssue,
): string {
  switch (issue.kind) {
    case 'required':
      return m.profile_script_options_error_required()
    case 'number':
      return m.profile_script_options_error_number()
    case 'integer':
      return m.profile_script_options_error_integer()
    case 'min':
      return m.profile_script_options_error_min({ min: String(issue.min) })
    case 'max':
      return m.profile_script_options_error_max({ max: String(issue.max) })
    case 'min_length':
      return m.profile_script_options_error_min_length({
        min: String(issue.min),
      })
    case 'max_length':
      return m.profile_script_options_error_max_length({
        max: String(issue.max),
      })
    case 'pattern':
      return m.profile_script_options_error_pattern({ pattern: issue.pattern })
    case 'invalid_choice':
      return m.profile_script_options_error_invalid_choice()
    case 'max_items':
      return m.profile_script_options_error_max_items({
        max: String(issue.max),
      })
  }
}

function formatFieldLabel(field: ScriptOptionField_Serialize): string {
  return field.required ? `${field.label} *` : field.label
}

function FieldMetaFooter({
  description,
  error,
}: {
  description?: string
  error?: ScriptOptionValidationIssue
}) {
  if (!description && !error) {
    return null
  }

  return (
    <div className="flex flex-col gap-1 px-1">
      {description && (
        <p
          data-slot="script-option-description"
          className="text-on-surface-variant text-xs leading-relaxed break-words"
        >
          {description}
        </p>
      )}

      {error && (
        <p
          role="alert"
          data-slot="script-option-error"
          className="text-error text-xs font-medium break-words"
        >
          {formatOptionValidationIssue(error)}
        </p>
      )}
    </div>
  )
}

function StringListFieldControl({
  field,
  items,
  disabled,
  error,
  onChange,
}: {
  field: Extract<ScriptOptionField_Serialize, { type: 'string_list' }>
  items: readonly string[]
  disabled?: boolean
  error?: ScriptOptionValidationIssue
  onChange: (nextItems: string[]) => void
}) {
  const [draftItem, setDraftItem] = useState('')

  const atCap = field.max_items != null && items.length >= field.max_items

  const handleAdd = () => {
    const trimmed = draftItem.trim()
    if (!trimmed || disabled || atCap) {
      return
    }
    onChange([...items, trimmed])
    setDraftItem('')
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      handleAdd()
    }
  }

  const handleRemove = (index: number) => {
    if (disabled) {
      return
    }
    onChange(items.filter((_, idx) => idx !== index))
  }

  return (
    <div
      data-slot="script-option-string-list"
      className="bg-surface-container rounded-large flex flex-col gap-3 p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-on-surface text-sm font-medium break-words">
          {formatFieldLabel(field)}
        </span>

        {field.max_items != null && (
          <span
            data-slot="script-option-string-list-count"
            className="text-on-surface-variant shrink-0 font-mono text-xs"
          >
            {items.length} / {field.max_items}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            variant="outlined"
            label={
              field.placeholder ??
              m.profile_script_options_list_add_placeholder()
            }
            value={draftItem}
            disabled={disabled || atCap}
            onChange={(event) => setDraftItem(event.target.value)}
            onKeyDown={handleKeyDown}
            data-slot="script-option-string-list-input"
          />
        </div>

        <Button
          type="button"
          variant="stroked"
          className="shrink-0"
          disabled={disabled || atCap || draftItem.trim().length === 0}
          onClick={handleAdd}
          data-slot="script-option-string-list-add"
        >
          <AddRounded className="size-4" aria-hidden />
          <span>{m.profile_script_options_list_add_action()}</span>
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="text-on-surface-variant px-1 text-xs">
          {m.profile_script_options_list_empty()}
        </p>
      ) : (
        <div
          data-slot="script-option-string-list-items"
          className="flex flex-wrap gap-1.5"
        >
          {items.map((item, idx) => (
            <span
              key={`${idx}:${item}`}
              data-slot="script-option-string-list-chip"
              className="bg-secondary-container text-on-secondary-container rounded-small inline-flex max-w-full items-center gap-1.5 py-1 pr-1.5 pl-2.5 text-xs"
            >
              <span className="truncate font-mono select-text">{item}</span>

              <button
                type="button"
                disabled={disabled}
                aria-label={m.profile_script_options_list_remove_item({ item })}
                onClick={() => handleRemove(idx)}
                data-slot="script-option-string-list-remove"
                className="hover:bg-on-secondary-container/12 focus-visible:outline-primary grid size-5 shrink-0 cursor-pointer place-content-center rounded-full transition-colors outline-none focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-38"
              >
                <CloseRounded className="size-3.5" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}

      <FieldMetaFooter description={field.description} error={error} />
    </div>
  )
}

/**
 * Pure, controlled schema-driven form renderer for declarative script options.
 * Free of RPC or profile coupling so future `ask.form()` prompts can reuse it directly.
 */
export function ScriptOptionsForm({
  fields,
  values,
  rawNumberInputs,
  errors,
  disabled = false,
  onFieldChange,
  onRawNumberInputChange,
}: ScriptOptionsFormProps) {
  const visibilityContext = resolveOptionVisibilityContext(fields, values)
  const groupedSections = groupScriptOptionFields(fields)
    .map((section) => ({
      group: section.group,
      visibleFields: section.fields.filter((field) =>
        isScriptOptionVisible(field, visibilityContext),
      ),
    }))
    .filter((section) => section.visibleFields.length > 0)

  return (
    <div data-slot="script-options-form" className="flex flex-col gap-4">
      {groupedSections.map((section) => (
        <section
          key={section.group ?? '__ungrouped__'}
          data-slot="script-options-group"
          data-option-group={section.group ?? undefined}
          className="flex flex-col gap-3"
        >
          {section.group !== null && (
            <h3
              data-slot="script-options-group-title"
              className="text-primary px-1 text-xs font-semibold tracking-wide uppercase"
            >
              {section.group}
            </h3>
          )}

          <div className="flex flex-col gap-3">
            {section.visibleFields.map((field) => {
              const currentValue = values[field.key]
              const fieldError = errors?.[field.key]
              const labelText = formatFieldLabel(field)

              switch (field.type) {
                case 'boolean': {
                  const checked =
                    typeof currentValue === 'boolean'
                      ? currentValue
                      : Boolean(field.default)
                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                      className="bg-surface-container rounded-large flex flex-col gap-1.5 px-4 py-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-on-surface text-sm font-medium break-words">
                            {labelText}
                          </span>

                          {field.description && (
                            <span
                              data-slot="script-option-description"
                              className="text-on-surface-variant text-xs leading-relaxed break-words"
                            >
                              {field.description}
                            </span>
                          )}
                        </div>

                        <Switch
                          checked={checked}
                          disabled={disabled}
                          aria-label={field.label}
                          onCheckedChange={(next) =>
                            onFieldChange(field.key, next)
                          }
                          data-slot="script-option-boolean"
                        />
                      </div>

                      {fieldError && (
                        <p
                          role="alert"
                          data-slot="script-option-error"
                          className="text-error text-xs font-medium"
                        >
                          {formatOptionValidationIssue(fieldError)}
                        </p>
                      )}
                    </div>
                  )
                }

                case 'string': {
                  const stringValue =
                    typeof currentValue === 'string' ? currentValue : ''
                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                      className="flex flex-col gap-1.5"
                    >
                      {field.secret ? (
                        <PasswordInput
                          variant="outlined"
                          label={labelText}
                          placeholder={field.placeholder}
                          value={stringValue}
                          disabled={disabled}
                          autoComplete="off"
                          toggleLabel={m.profile_script_options_toggle_secret({
                            label: field.label,
                          })}
                          onChange={(event) =>
                            onFieldChange(field.key, event.target.value)
                          }
                          data-slot="script-option-secret"
                        />
                      ) : field.multiline ? (
                        <Textarea
                          variant="outlined"
                          label={labelText}
                          placeholder={field.placeholder}
                          rows={3}
                          value={stringValue}
                          disabled={disabled}
                          onChange={(event) =>
                            onFieldChange(field.key, event.target.value)
                          }
                          data-slot="script-option-textarea"
                        />
                      ) : (
                        <Input
                          variant="outlined"
                          label={labelText}
                          placeholder={field.placeholder}
                          value={stringValue}
                          disabled={disabled}
                          onChange={(event) =>
                            onFieldChange(field.key, event.target.value)
                          }
                          data-slot="script-option-string"
                        />
                      )}

                      <FieldMetaFooter
                        description={field.description}
                        error={fieldError}
                      />
                    </div>
                  )
                }

                case 'number': {
                  const rawOverride = rawNumberInputs?.[field.key]
                  const displayValue =
                    rawOverride !== undefined
                      ? rawOverride
                      : typeof currentValue === 'number' &&
                          Number.isFinite(currentValue)
                        ? String(currentValue)
                        : ''

                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                      className="flex flex-col gap-1.5"
                    >
                      <Input
                        variant="outlined"
                        type="number"
                        inputMode={field.integer ? 'numeric' : 'decimal'}
                        label={labelText}
                        min={field.min ?? undefined}
                        max={field.max ?? undefined}
                        step={field.step ?? (field.integer ? 1 : 'any')}
                        value={displayValue}
                        disabled={disabled}
                        onChange={(event) => {
                          const raw = event.target.value
                          onRawNumberInputChange?.(field.key, raw)
                          if (raw.trim().length === 0) {
                            onFieldChange(field.key, undefined)
                            return
                          }
                          const parsed = Number(raw)
                          if (Number.isFinite(parsed)) {
                            onFieldChange(field.key, parsed)
                          }
                        }}
                        onBlur={() => {
                          if (
                            typeof currentValue === 'number' &&
                            Number.isFinite(currentValue)
                          ) {
                            onRawNumberInputChange?.(field.key, undefined)
                          }
                        }}
                        data-slot="script-option-number"
                      />

                      <FieldMetaFooter
                        description={field.description}
                        error={fieldError}
                      />
                    </div>
                  )
                }

                case 'select': {
                  const selected =
                    typeof currentValue === 'string' ? currentValue : ''
                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                      className="flex flex-col gap-1.5"
                    >
                      <Select
                        variant="outlined"
                        value={selected}
                        disabled={disabled}
                        onValueChange={(next) => onFieldChange(field.key, next)}
                      >
                        <SelectTrigger
                          aria-label={field.label}
                          data-slot="script-option-select"
                        >
                          <SelectValue placeholder={labelText} />
                        </SelectTrigger>

                        <SelectContent>
                          {field.options.map((choice) => (
                            <SelectItem key={choice.value} value={choice.value}>
                              {choice.description
                                ? `${choice.label} — ${choice.description}`
                                : choice.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <FieldMetaFooter
                        description={field.description}
                        error={fieldError}
                      />
                    </div>
                  )
                }

                case 'multiselect': {
                  const selectedList = Array.isArray(currentValue)
                    ? currentValue.filter(
                        (item): item is string => typeof item === 'string',
                      )
                    : []
                  const selectedSet = new Set(selectedList)

                  const toggleChoice = (choiceValue: string, next: boolean) => {
                    if (next) {
                      const ordered = field.options
                        .map((item) => item.value)
                        .filter(
                          (val) => val === choiceValue || selectedSet.has(val),
                        )
                      onFieldChange(field.key, ordered)
                    } else {
                      onFieldChange(
                        field.key,
                        selectedList.filter((val) => val !== choiceValue),
                      )
                    }
                  }

                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                      className="bg-surface-container rounded-large flex flex-col gap-2.5 p-3.5"
                    >
                      <span className="text-on-surface text-sm font-medium break-words">
                        {labelText}
                      </span>

                      <div
                        data-slot="script-option-multiselect"
                        className="flex flex-col gap-1.5"
                      >
                        {field.options.map((choice) => {
                          const checked = selectedSet.has(choice.value)
                          return (
                            <label
                              key={choice.value}
                              className="bg-surface-container-low hover:bg-surface-container-high rounded-medium flex cursor-pointer items-start gap-3 px-3 py-2 transition-colors"
                            >
                              <Checkbox
                                checked={checked}
                                disabled={disabled}
                                onCheckedChange={(state) =>
                                  toggleChoice(choice.value, state === true)
                                }
                                className="mt-0.5"
                              />

                              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <span className="text-on-surface text-sm leading-snug break-words">
                                  {choice.label}
                                </span>

                                {choice.description && (
                                  <span className="text-on-surface-variant text-xs leading-relaxed break-words">
                                    {choice.description}
                                  </span>
                                )}
                              </span>
                            </label>
                          )
                        })}
                      </div>

                      <FieldMetaFooter
                        description={field.description}
                        error={fieldError}
                      />
                    </div>
                  )
                }

                case 'string_list': {
                  const listItems = Array.isArray(currentValue)
                    ? currentValue.filter(
                        (item): item is string => typeof item === 'string',
                      )
                    : []
                  return (
                    <div
                      key={field.key}
                      data-slot="script-option-field"
                      data-option-key={field.key}
                      data-option-type={field.type}
                    >
                      <StringListFieldControl
                        field={field}
                        items={listItems}
                        disabled={disabled}
                        error={fieldError}
                        onChange={(nextItems) =>
                          onFieldChange(field.key, nextItems)
                        }
                      />
                    </div>
                  )
                }
              }
              return null
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
