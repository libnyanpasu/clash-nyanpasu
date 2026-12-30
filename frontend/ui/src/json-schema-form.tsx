import AddRounded from '~icons/material-symbols/add-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import { useState, type KeyboardEvent } from 'react'
import { cn } from '@nyanpasu/utils'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { Input, PasswordInput, Textarea } from './input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select'
import { Switch } from './switch'

export type JsonFormValue =
  | null
  | boolean
  | number
  | string
  | JsonFormValue[]
  | { [key: string]: JsonFormValue }

export type JsonSchemaDraftValues = Record<string, JsonFormValue | undefined>

export interface JsonSchemaChoice {
  readonly const: string
  readonly title?: string
  readonly description?: string
}

export interface JsonArrayItemsSchema {
  readonly type?: string
  readonly pattern?: string
  readonly minLength?: number
  readonly maxLength?: number
  readonly enum?: readonly string[]
  readonly oneOf?: readonly JsonSchemaChoice[]
}

export type JsonPropertySchema =
  | {
      readonly type: 'boolean'
      readonly title?: string
      readonly description?: string
      readonly default?: boolean
    }
  | {
      readonly type: 'string'
      readonly title?: string
      readonly description?: string
      readonly default?: string
      readonly format?: string
      readonly writeOnly?: boolean
      readonly pattern?: string
      readonly minLength?: number
      readonly maxLength?: number
      readonly enum?: readonly string[]
      readonly oneOf?: readonly JsonSchemaChoice[]
    }
  | {
      readonly type: 'number'
      readonly title?: string
      readonly description?: string
      readonly default?: number | null
      readonly minimum?: number | null
      readonly maximum?: number | null
      readonly multipleOf?: number | null
    }
  | {
      readonly type: 'integer'
      readonly title?: string
      readonly description?: string
      readonly default?: number
      readonly minimum?: number
      readonly maximum?: number
      readonly multipleOf?: number
    }
  | {
      readonly type: 'array'
      readonly title?: string
      readonly description?: string
      readonly default?: readonly string[]
      readonly items: JsonArrayItemsSchema
      readonly minItems?: number
      readonly maxItems?: number
      readonly uniqueItems?: boolean
    }

export interface JsonObjectSchema {
  readonly $schema?: string
  readonly type: string
  readonly title?: string
  readonly description?: string
  readonly properties: Readonly<Record<string, JsonPropertySchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
}

export type UiRuleEffect = 'SHOW' | 'HIDE' | 'ENABLE' | 'DISABLE'

export interface UiConditionSchema {
  readonly const?: JsonFormValue
  readonly enum?: readonly JsonFormValue[]
}

export interface UiRuleCondition {
  readonly scope: string
  readonly schema: UiConditionSchema
}

export interface UiRule {
  readonly effect: UiRuleEffect
  readonly condition: UiRuleCondition
}

export interface UiControlOptions {
  readonly placeholder?: string
  readonly multi?: boolean
  readonly format?: string
}

export type UiSchemaElement =
  | {
      readonly type: 'VerticalLayout'
      readonly elements: readonly UiSchemaElement[]
      readonly rule?: UiRule
    }
  | {
      readonly type: 'HorizontalLayout'
      readonly elements: readonly UiSchemaElement[]
      readonly rule?: UiRule
    }
  | {
      readonly type: 'Group'
      readonly label: string
      readonly description?: string
      readonly elements: readonly UiSchemaElement[]
      readonly rule?: UiRule
    }
  | {
      readonly type: 'Control'
      readonly scope: string
      readonly label?: string
      readonly description?: string
      readonly options?: UiControlOptions
      readonly rule?: UiRule
    }

export type JsonSchemaValidationIssue =
  | { readonly kind: 'required' }
  | { readonly kind: 'number' }
  | { readonly kind: 'integer' }
  | { readonly kind: 'minimum'; readonly min: number }
  | { readonly kind: 'maximum'; readonly max: number }
  | { readonly kind: 'multiple_of'; readonly step: number }
  | { readonly kind: 'min_length'; readonly min: number }
  | { readonly kind: 'max_length'; readonly max: number }
  | { readonly kind: 'pattern'; readonly pattern: string }
  | { readonly kind: 'invalid_choice' }
  | { readonly kind: 'min_items'; readonly min: number }
  | { readonly kind: 'max_items'; readonly max: number }
  | { readonly kind: 'duplicate_item'; readonly value: string }

export interface JsonSchemaFormMessages {
  readonly listAddPlaceholder: string
  readonly listAddAction: string
  readonly listEmpty: string
  readonly listRemoveItem: (item: string) => string
  readonly toggleSecretVisibility: (label: string) => string
  readonly formatValidationIssue: (issue: JsonSchemaValidationIssue) => string
}

const DEFAULT_MESSAGES: JsonSchemaFormMessages = {
  listAddPlaceholder: 'Add item...',
  listAddAction: 'Add',
  listEmpty: 'No items added yet.',
  listRemoveItem: (item) => `Remove ${item}`,
  toggleSecretVisibility: (label) => `Toggle ${label} visibility`,
  formatValidationIssue: (issue) => {
    switch (issue.kind) {
      case 'required':
        return 'This field is required.'
      case 'number':
        return 'Enter a valid number.'
      case 'integer':
        return 'Enter a whole integer.'
      case 'minimum':
        return `Must be at least ${issue.min}.`
      case 'maximum':
        return `Must be at most ${issue.max}.`
      case 'multiple_of':
        return `Must be a multiple of ${issue.step}.`
      case 'min_length':
        return `Must be at least ${issue.min} characters.`
      case 'max_length':
        return `Must be at most ${issue.max} characters.`
      case 'pattern':
        return `Must match pattern: ${issue.pattern}`
      case 'invalid_choice':
        return 'Select one of the allowed options.'
      case 'min_items':
        return `Add at least ${issue.min} items.`
      case 'max_items':
        return `Cannot exceed ${issue.max} items.`
      case 'duplicate_item':
        return `Duplicate item: ${issue.value}`
    }
  },
}

const PROPERTIES_SCOPE_PREFIX = '#/properties/'
const PROPERTY_KEY_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/

export function parseJsonFormsPropertyScope(scope: string): string | null {
  if (!scope.startsWith(PROPERTIES_SCOPE_PREFIX)) {
    return null
  }
  const key = scope.slice(PROPERTIES_SCOPE_PREFIX.length)
  return PROPERTY_KEY_RE.test(key) ? key : null
}

export function buildDefaultUiSchema(
  schema: JsonObjectSchema,
): UiSchemaElement {
  return {
    type: 'VerticalLayout',
    elements: Object.keys(schema.properties).map((key) => ({
      type: 'Control',
      scope: `${PROPERTIES_SCOPE_PREFIX}${key}`,
    })),
  }
}

export function normalizePropertyChoices(choicesSource: {
  readonly enum?: readonly string[]
  readonly oneOf?: readonly JsonSchemaChoice[]
}):
  | readonly {
      readonly value: string
      readonly label: string
      readonly description?: string
    }[]
  | null {
  if (choicesSource.oneOf && choicesSource.oneOf.length > 0) {
    return choicesSource.oneOf.map((choice) => ({
      value: choice.const,
      label: choice.title ?? choice.const,
      description: choice.description,
    }))
  }
  if (choicesSource.enum && choicesSource.enum.length > 0) {
    return choicesSource.enum.map((val) => ({
      value: val,
      label: val,
    }))
  }
  return null
}

export function getPropertyDefaultValue(
  prop: JsonPropertySchema,
): JsonFormValue | undefined {
  switch (prop.type) {
    case 'boolean':
      return typeof prop.default === 'boolean' ? prop.default : undefined
    case 'string':
      return typeof prop.default === 'string' ? prop.default : undefined
    case 'number':
    case 'integer':
      return typeof prop.default === 'number' && Number.isFinite(prop.default)
        ? prop.default
        : undefined
    case 'array':
      return Array.isArray(prop.default) ? [...prop.default] : undefined
  }
}

export function jsonFormValuesEqual(
  left: JsonFormValue | undefined,
  right: JsonFormValue | undefined,
): boolean {
  if (left === right) {
    return true
  }
  if (
    left === undefined ||
    right === undefined ||
    left === null ||
    right === null
  ) {
    return false
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, idx) => jsonFormValuesEqual(item, right[idx]))
    )
  }
  if (
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftKeys = Object.keys(left)
    const rightKeys = Object.keys(right)
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key) => jsonFormValuesEqual(left[key], right[key]))
    )
  }
  return false
}

export function buildInitialJsonSchemaDraftValues(
  schema: JsonObjectSchema,
  savedValues: Readonly<Record<string, JsonFormValue>>,
  effectiveValues?: Readonly<Record<string, JsonFormValue>>,
): JsonSchemaDraftValues {
  const draft: JsonSchemaDraftValues = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const candidate =
      savedValues[key] !== undefined
        ? savedValues[key]
        : effectiveValues?.[key] !== undefined
          ? effectiveValues[key]
          : getPropertyDefaultValue(prop)
    if (candidate !== undefined && candidate !== null) {
      draft[key] = Array.isArray(candidate) ? [...candidate] : candidate
    }
  }
  return draft
}

export function buildDefaultJsonSchemaDraftValues(
  schema: JsonObjectSchema,
): JsonSchemaDraftValues {
  const draft: JsonSchemaDraftValues = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const def = getPropertyDefaultValue(prop)
    if (def !== undefined) {
      draft[key] = Array.isArray(def) ? [...def] : def
    }
  }
  return draft
}

export function resolveJsonSchemaEffectiveValues(
  schema: JsonObjectSchema,
  draftValues: Readonly<JsonSchemaDraftValues>,
): Record<string, JsonFormValue> {
  const resolved: Record<string, JsonFormValue> = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const draft = draftValues[key]
    if (draft !== undefined && draft !== null) {
      resolved[key] = draft
      continue
    }
    const def = getPropertyDefaultValue(prop)
    if (def !== undefined) {
      resolved[key] = def
    }
  }
  return resolved
}

export function evaluateUiRule(
  rule: UiRule | undefined,
  effectiveValues: Readonly<Record<string, JsonFormValue>>,
): { readonly visible: boolean; readonly enabled: boolean } {
  if (!rule) {
    return { visible: true, enabled: true }
  }
  const targetKey = parseJsonFormsPropertyScope(rule.condition.scope)
  const actual = targetKey ? effectiveValues[targetKey] : undefined

  let matched = false
  if (actual !== undefined) {
    if (rule.condition.schema.const !== undefined) {
      matched = jsonFormValuesEqual(actual, rule.condition.schema.const)
    } else if (Array.isArray(rule.condition.schema.enum)) {
      matched = rule.condition.schema.enum.some((candidate) =>
        jsonFormValuesEqual(actual, candidate),
      )
    }
  }

  switch (rule.effect) {
    case 'SHOW':
      return { visible: matched, enabled: true }
    case 'HIDE':
      return { visible: !matched, enabled: true }
    case 'ENABLE':
      return { visible: true, enabled: matched }
    case 'DISABLE':
      return { visible: true, enabled: !matched }
  }
}

function isMultipleOfStep(value: number, step: number): boolean {
  const quotient = value / step
  return Math.abs(quotient - Math.round(quotient)) <= 1e-9
}

function validateSingleProperty(
  prop: JsonPropertySchema,
  required: boolean,
  value: JsonFormValue | undefined,
  rawNumberInput: string | undefined,
): JsonSchemaValidationIssue | null {
  if (prop.type === 'number' || prop.type === 'integer') {
    if (rawNumberInput !== undefined && rawNumberInput.trim().length > 0) {
      const parsed = Number(rawNumberInput)
      if (!Number.isFinite(parsed)) {
        return { kind: 'number' }
      }
      if (prop.type === 'integer' && !Number.isInteger(parsed)) {
        return { kind: 'integer' }
      }
    }
  }

  const hasDefault = getPropertyDefaultValue(prop) !== undefined
  if (value === undefined || value === null) {
    if (required && !hasDefault) {
      return { kind: 'required' }
    }
    return null
  }

  switch (prop.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : { kind: 'invalid_choice' }

    case 'string': {
      if (typeof value !== 'string') {
        return { kind: 'invalid_choice' }
      }
      if (value.length === 0) {
        return required && !hasDefault ? { kind: 'required' } : null
      }
      const charCount = [...value].length
      if (prop.minLength != null && charCount < prop.minLength) {
        return { kind: 'min_length', min: prop.minLength }
      }
      if (prop.maxLength != null && charCount > prop.maxLength) {
        return { kind: 'max_length', max: prop.maxLength }
      }
      if (prop.pattern) {
        try {
          const re = new RegExp(prop.pattern)
          if (!re.test(value)) {
            return { kind: 'pattern', pattern: prop.pattern }
          }
        } catch {
          return { kind: 'pattern', pattern: prop.pattern }
        }
      }
      const choices = normalizePropertyChoices(prop)
      if (choices && !choices.some((c) => c.value === value)) {
        return { kind: 'invalid_choice' }
      }
      return null
    }

    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return { kind: 'number' }
      }
      if (prop.type === 'integer' && !Number.isInteger(value)) {
        return { kind: 'integer' }
      }
      if (prop.minimum != null && value < prop.minimum) {
        return { kind: 'minimum', min: prop.minimum }
      }
      if (prop.maximum != null && value > prop.maximum) {
        return { kind: 'maximum', max: prop.maximum }
      }
      if (
        prop.multipleOf != null &&
        prop.multipleOf > 0 &&
        !isMultipleOfStep(value, prop.multipleOf)
      ) {
        return { kind: 'multiple_of', step: prop.multipleOf }
      }
      return null
    }

    case 'array': {
      if (!Array.isArray(value)) {
        return { kind: 'invalid_choice' }
      }
      if (prop.minItems != null && value.length < prop.minItems) {
        return { kind: 'min_items', min: prop.minItems }
      }
      if (prop.maxItems != null && value.length > prop.maxItems) {
        return { kind: 'max_items', max: prop.maxItems }
      }
      const choices = normalizePropertyChoices(prop.items)
      const enforceUnique = Boolean(prop.uniqueItems) || choices !== null
      const seen = new Set<string>()
      for (const item of value) {
        if (typeof item !== 'string') {
          return { kind: 'invalid_choice' }
        }
        const charCount = [...item].length
        if (prop.items.minLength != null && charCount < prop.items.minLength) {
          return { kind: 'min_length', min: prop.items.minLength }
        }
        if (prop.items.maxLength != null && charCount > prop.items.maxLength) {
          return { kind: 'max_length', max: prop.items.maxLength }
        }
        if (prop.items.pattern) {
          try {
            const re = new RegExp(prop.items.pattern)
            if (!re.test(item)) {
              return { kind: 'pattern', pattern: prop.items.pattern }
            }
          } catch {
            return { kind: 'pattern', pattern: prop.items.pattern }
          }
        }
        if (choices && !choices.some((c) => c.value === item)) {
          return { kind: 'invalid_choice' }
        }
        if (enforceUnique) {
          if (seen.has(item)) {
            return { kind: 'duplicate_item', value: item }
          }
          seen.add(item)
        }
      }
      return null
    }
  }
}

export function validateJsonSchemaValues(
  schema: JsonObjectSchema,
  draftValues: Readonly<JsonSchemaDraftValues>,
  rawNumberInputs?: Readonly<Record<string, string>>,
): Record<string, JsonSchemaValidationIssue> {
  const requiredSet = new Set(schema.required ?? [])
  const errors: Record<string, JsonSchemaValidationIssue> = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const issue = validateSingleProperty(
      prop,
      requiredSet.has(key),
      draftValues[key],
      rawNumberInputs?.[key],
    )
    if (issue) {
      errors[key] = issue
    }
  }
  return errors
}

export function serializeJsonSchemaPayload(
  schema: JsonObjectSchema,
  draftValues: Readonly<JsonSchemaDraftValues>,
): Record<string, JsonFormValue> {
  const requiredSet = new Set(schema.required ?? [])
  const payload: Record<string, JsonFormValue> = {}
  for (const [key, prop] of Object.entries(schema.properties)) {
    const value = draftValues[key]
    if (value === undefined || value === null) {
      continue
    }
    if (
      prop.type === 'string' &&
      value === '' &&
      !requiredSet.has(key) &&
      getPropertyDefaultValue(prop) === undefined
    ) {
      continue
    }
    payload[key] = Array.isArray(value) ? [...value] : value
  }
  return payload
}

export function areJsonSchemaDraftsEqual(
  schema: JsonObjectSchema,
  left: Readonly<JsonSchemaDraftValues>,
  right: Readonly<JsonSchemaDraftValues>,
): boolean {
  const leftResolved = serializeJsonSchemaPayload(schema, left)
  const rightResolved = serializeJsonSchemaPayload(schema, right)
  return jsonFormValuesEqual(leftResolved, rightResolved)
}

export interface JsonSchemaFormProps {
  schema: JsonObjectSchema
  uiSchema?: UiSchemaElement
  values: Readonly<JsonSchemaDraftValues>
  rawNumberInputs?: Readonly<Record<string, string>>
  errors?: Readonly<Record<string, JsonSchemaValidationIssue>>
  disabled?: boolean
  messages?: Partial<JsonSchemaFormMessages>
  className?: string
  onFieldChange: (key: string, nextValue: JsonFormValue | undefined) => void
  onRawNumberInputChange?: (key: string, nextRaw: string | undefined) => void
}

function FieldMetaFooter({
  description,
  error,
  messages,
}: {
  description?: string
  error?: JsonSchemaValidationIssue
  messages: JsonSchemaFormMessages
}) {
  if (!description && !error) {
    return null
  }

  return (
    <div className="flex flex-col gap-1 px-1">
      {description && (
        <p
          data-slot="json-schema-field-description"
          className="text-on-surface-variant text-xs leading-relaxed break-words"
        >
          {description}
        </p>
      )}

      {error && (
        <p
          role="alert"
          data-slot="json-schema-field-error"
          className="text-error text-xs font-medium break-words"
        >
          {messages.formatValidationIssue(error)}
        </p>
      )}
    </div>
  )
}

function StringListControl({
  fieldKey,
  labelText,
  description,
  placeholder,
  maxItems,
  items,
  disabled,
  error,
  messages,
  onChange,
}: {
  fieldKey: string
  labelText: string
  description?: string
  placeholder?: string
  maxItems?: number
  items: readonly string[]
  disabled?: boolean
  error?: JsonSchemaValidationIssue
  messages: JsonSchemaFormMessages
  onChange: (nextItems: string[]) => void
}) {
  const [draftItem, setDraftItem] = useState('')
  const atCap = maxItems != null && items.length >= maxItems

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
      data-slot="json-schema-field"
      data-schema-key={fieldKey}
      data-schema-widget="string-list"
      className="bg-surface-container rounded-large flex flex-col gap-3 p-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-on-surface text-sm font-medium break-words">
          {labelText}
        </span>

        {maxItems != null && (
          <span
            data-slot="json-schema-string-list-count"
            className="text-on-surface-variant shrink-0 font-mono text-xs"
          >
            {items.length} / {maxItems}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            variant="outlined"
            label={placeholder ?? messages.listAddPlaceholder}
            value={draftItem}
            disabled={disabled || atCap}
            onChange={(event) => setDraftItem(event.target.value)}
            onKeyDown={handleKeyDown}
            data-slot="json-schema-string-list-input"
          />
        </div>

        <Button
          type="button"
          variant="tonal"
          className="shrink-0"
          disabled={disabled || atCap || draftItem.trim().length === 0}
          onClick={handleAdd}
          data-slot="json-schema-string-list-add"
        >
          <AddRounded className="size-4" aria-hidden />
          <span>{messages.listAddAction}</span>
        </Button>
      </div>

      {items.length === 0 ? (
        <p className="text-on-surface-variant px-1 text-xs">
          {messages.listEmpty}
        </p>
      ) : (
        <div
          data-slot="json-schema-string-list-items"
          className="flex flex-wrap gap-1.5"
        >
          {items.map((item, idx) => (
            <span
              key={`${idx}:${item}`}
              data-slot="json-schema-string-list-chip"
              className="bg-secondary-container text-on-secondary-container rounded-small inline-flex max-w-full items-center gap-1.5 py-1 pr-1.5 pl-2.5 text-xs"
            >
              <span className="truncate font-mono select-text">{item}</span>

              <button
                type="button"
                disabled={disabled}
                aria-label={messages.listRemoveItem(item)}
                onClick={() => handleRemove(idx)}
                data-slot="json-schema-string-list-remove"
                className="hover:bg-on-secondary-container/12 focus-visible:outline-primary grid size-5 shrink-0 cursor-pointer place-content-center rounded-full transition-colors outline-none focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-38"
              >
                <CloseRounded className="size-3.5" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}

      <FieldMetaFooter
        description={description}
        error={error}
        messages={messages}
      />
    </div>
  )
}

/**
 * Standard JSON Schema (Draft 2020-12 subset) + JSON Forms `uiSchema` M3E form
 * renderer built natively on `@nyanpasu/ui` controls.
 */
export function JsonSchemaForm({
  schema,
  uiSchema,
  values,
  rawNumberInputs,
  errors,
  disabled = false,
  messages: customMessages,
  className,
  onFieldChange,
  onRawNumberInputChange,
}: JsonSchemaFormProps) {
  const messages: JsonSchemaFormMessages = {
    ...DEFAULT_MESSAGES,
    ...customMessages,
  }
  const requiredSet = new Set(schema.required ?? [])
  const effectiveValues = resolveJsonSchemaEffectiveValues(schema, values)
  const rootUi = uiSchema ?? buildDefaultUiSchema(schema)

  const renderControl = (
    control: Extract<UiSchemaElement, { type: 'Control' }>,
    parentDisabled: boolean,
  ) => {
    const key = parseJsonFormsPropertyScope(control.scope)
    if (!key) {
      return null
    }
    const prop = schema.properties[key]
    if (!prop) {
      return null
    }

    const ruleState = evaluateUiRule(control.rule, effectiveValues)
    if (!ruleState.visible) {
      return null
    }

    const controlDisabled = parentDisabled || !ruleState.enabled
    const baseLabel = control.label ?? prop.title ?? key
    const labelText = requiredSet.has(key) ? `${baseLabel} *` : baseLabel
    const description = control.description ?? prop.description
    const currentValue = values[key]
    const fieldError = errors?.[key]

    switch (prop.type) {
      case 'boolean': {
        const checked =
          typeof currentValue === 'boolean'
            ? currentValue
            : Boolean(prop.default)
        return (
          <div
            key={key}
            data-slot="json-schema-field"
            data-schema-key={key}
            data-schema-widget="boolean"
            className="bg-surface-container rounded-large flex flex-col gap-1.5 px-4 py-3"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-on-surface text-sm font-medium break-words">
                  {labelText}
                </span>

                {description && (
                  <span
                    data-slot="json-schema-field-description"
                    className="text-on-surface-variant text-xs leading-relaxed break-words"
                  >
                    {description}
                  </span>
                )}
              </div>

              <Switch
                checked={checked}
                disabled={controlDisabled}
                aria-label={baseLabel}
                onCheckedChange={(next) => onFieldChange(key, next)}
                data-slot="json-schema-boolean"
              />
            </div>

            {fieldError && (
              <p
                role="alert"
                data-slot="json-schema-field-error"
                className="text-error text-xs font-medium"
              >
                {messages.formatValidationIssue(fieldError)}
              </p>
            )}
          </div>
        )
      }

      case 'string': {
        const choices = normalizePropertyChoices(prop)
        if (choices) {
          const selected =
            typeof currentValue === 'string'
              ? currentValue
              : typeof prop.default === 'string'
                ? prop.default
                : ''
          return (
            <div
              key={key}
              data-slot="json-schema-field"
              data-schema-key={key}
              data-schema-widget="select"
              className="flex flex-col gap-1.5"
            >
              <span className="text-on-surface-variant px-1 text-xs font-medium">
                {labelText}
              </span>

              <Select
                variant="outlined"
                value={selected}
                disabled={controlDisabled}
                onValueChange={(next) => onFieldChange(key, next)}
              >
                <SelectTrigger
                  aria-label={baseLabel}
                  data-slot="json-schema-select"
                >
                  <SelectValue
                    placeholder={control.options?.placeholder ?? labelText}
                  />
                </SelectTrigger>

                <SelectContent>
                  {choices.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.description
                        ? `${choice.label} — ${choice.description}`
                        : choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <FieldMetaFooter
                description={description}
                error={fieldError}
                messages={messages}
              />
            </div>
          )
        }

        const stringValue = typeof currentValue === 'string' ? currentValue : ''
        const isSecret =
          Boolean(prop.writeOnly) ||
          prop.format === 'password' ||
          control.options?.format === 'password'
        const isMulti = Boolean(control.options?.multi)

        return (
          <div
            key={key}
            data-slot="json-schema-field"
            data-schema-key={key}
            data-schema-widget={
              isSecret ? 'password' : isMulti ? 'textarea' : 'string'
            }
            className="flex flex-col gap-1.5"
          >
            {isSecret ? (
              <PasswordInput
                variant="outlined"
                label={labelText}
                placeholder={control.options?.placeholder}
                value={stringValue}
                disabled={controlDisabled}
                autoComplete="off"
                toggleLabel={messages.toggleSecretVisibility(baseLabel)}
                onChange={(event) => onFieldChange(key, event.target.value)}
                aria-invalid={fieldError ? true : undefined}
                data-slot="json-schema-password"
              />
            ) : isMulti ? (
              <Textarea
                variant="outlined"
                label={labelText}
                placeholder={control.options?.placeholder}
                rows={3}
                value={stringValue}
                disabled={controlDisabled}
                onChange={(event) => onFieldChange(key, event.target.value)}
                aria-invalid={fieldError ? true : undefined}
                data-slot="json-schema-textarea"
              />
            ) : (
              <Input
                variant="outlined"
                label={labelText}
                placeholder={control.options?.placeholder}
                value={stringValue}
                disabled={controlDisabled}
                onChange={(event) => onFieldChange(key, event.target.value)}
                aria-invalid={fieldError ? true : undefined}
                data-slot="json-schema-string"
              />
            )}

            <FieldMetaFooter
              description={description}
              error={fieldError}
              messages={messages}
            />
          </div>
        )
      }

      case 'number':
      case 'integer': {
        const isInt = prop.type === 'integer'
        const rawOverride = rawNumberInputs?.[key]
        const displayValue =
          rawOverride !== undefined
            ? rawOverride
            : typeof currentValue === 'number' && Number.isFinite(currentValue)
              ? String(currentValue)
              : ''

        return (
          <div
            key={key}
            data-slot="json-schema-field"
            data-schema-key={key}
            data-schema-widget={prop.type}
            className="flex flex-col gap-1.5"
          >
            <Input
              variant="outlined"
              type="number"
              inputMode={isInt ? 'numeric' : 'decimal'}
              label={labelText}
              placeholder={control.options?.placeholder}
              min={prop.minimum ?? undefined}
              max={prop.maximum ?? undefined}
              step={prop.multipleOf ?? (isInt ? 1 : 'any')}
              value={displayValue}
              disabled={controlDisabled}
              onChange={(event) => {
                const raw = event.target.value
                onRawNumberInputChange?.(key, raw)
                if (raw.trim().length === 0) {
                  onFieldChange(key, undefined)
                  return
                }
                const parsed = Number(raw)
                if (Number.isFinite(parsed)) {
                  onFieldChange(key, parsed)
                }
              }}
              onBlur={() => {
                if (
                  typeof currentValue === 'number' &&
                  Number.isFinite(currentValue)
                ) {
                  onRawNumberInputChange?.(key, undefined)
                }
              }}
              aria-invalid={fieldError ? true : undefined}
              data-slot="json-schema-number"
            />

            <FieldMetaFooter
              description={description}
              error={fieldError}
              messages={messages}
            />
          </div>
        )
      }

      case 'array': {
        const listItems = Array.isArray(currentValue)
          ? currentValue.filter(
              (item): item is string => typeof item === 'string',
            )
          : []
        const choices = normalizePropertyChoices(prop.items)

        if (choices) {
          const selectedSet = new Set(listItems)
          const toggleChoice = (choiceValue: string, next: boolean) => {
            if (next) {
              const ordered = choices
                .map((item) => item.value)
                .filter((val) => val === choiceValue || selectedSet.has(val))
              onFieldChange(key, ordered)
            } else {
              onFieldChange(
                key,
                listItems.filter((val) => val !== choiceValue),
              )
            }
          }

          return (
            <div
              key={key}
              data-slot="json-schema-field"
              data-schema-key={key}
              data-schema-widget="multiselect"
              className="bg-surface-container rounded-large flex flex-col gap-2.5 p-3.5"
            >
              <span className="text-on-surface text-sm font-medium break-words">
                {labelText}
              </span>

              <div
                data-slot="json-schema-multiselect"
                className="flex flex-col gap-1.5"
              >
                {choices.map((choice) => {
                  const checked = selectedSet.has(choice.value)
                  return (
                    <label
                      key={choice.value}
                      className="bg-surface-container-low hover:bg-surface-container-high rounded-medium flex cursor-pointer items-start gap-3 px-3 py-2 transition-colors"
                    >
                      <Checkbox
                        checked={checked}
                        disabled={controlDisabled}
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
                description={description}
                error={fieldError}
                messages={messages}
              />
            </div>
          )
        }

        return (
          <StringListControl
            key={key}
            fieldKey={key}
            labelText={labelText}
            description={description}
            placeholder={control.options?.placeholder}
            maxItems={prop.maxItems}
            items={listItems}
            disabled={controlDisabled}
            error={fieldError}
            messages={messages}
            onChange={(nextItems) => onFieldChange(key, nextItems)}
          />
        )
      }
    }
  }

  const renderElement = (
    element: UiSchemaElement,
    keyPath: string,
    parentDisabled: boolean,
  ): React.ReactNode => {
    if (element.type === 'Control') {
      return renderControl(element, parentDisabled)
    }

    const ruleState = evaluateUiRule(element.rule, effectiveValues)
    if (!ruleState.visible) {
      return null
    }
    const nextDisabled = parentDisabled || !ruleState.enabled
    const children = element.elements
      .map((child, idx) =>
        renderElement(child, `${keyPath}.${idx}`, nextDisabled),
      )
      .filter((node) => node !== null)

    if (children.length === 0) {
      return null
    }

    switch (element.type) {
      case 'VerticalLayout':
        return (
          <div
            key={keyPath}
            data-slot="json-schema-vertical-layout"
            className="flex flex-col gap-3.5"
          >
            {children}
          </div>
        )

      case 'HorizontalLayout':
        return (
          <div
            key={keyPath}
            data-slot="json-schema-horizontal-layout"
            className="grid grid-cols-1 gap-3.5 sm:grid-cols-2"
          >
            {children}
          </div>
        )

      case 'Group':
        return (
          <section
            key={keyPath}
            data-slot="json-schema-group"
            data-schema-group={element.label}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-0.5 px-1">
              <h3
                data-slot="json-schema-group-title"
                className="text-primary text-xs font-semibold tracking-wide uppercase"
              >
                {element.label}
              </h3>

              {element.description && (
                <p
                  data-slot="json-schema-group-description"
                  className="text-on-surface-variant text-xs leading-relaxed"
                >
                  {element.description}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-3">{children}</div>
          </section>
        )
    }
  }

  return (
    <div
      data-slot="json-schema-form"
      className={cn('flex flex-col gap-4', className)}
    >
      {renderElement(rootUi, 'root', disabled)}
    </div>
  )
}
