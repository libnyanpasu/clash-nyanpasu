import type {
  ScriptManifest_Serialize,
  ScriptOptionChoice_Serialize,
  ScriptOptionField_Serialize,
  Value,
} from '@nyanpasu/rpc/types'

/** Hard 64 KiB cap on serialized script options JSON enforced by the backend. */
export const SCRIPT_OPTIONS_MAX_JSON_BYTES = 64 * 1024

export type ScriptOptionDraftValues = Record<string, Value | undefined>

export type ScriptOptionValidationIssue =
  | { kind: 'required' }
  | { kind: 'number' }
  | { kind: 'integer' }
  | { kind: 'min'; min: number }
  | { kind: 'max'; max: number }
  | { kind: 'min_length'; min: number }
  | { kind: 'max_length'; max: number }
  | { kind: 'pattern'; pattern: string }
  | { kind: 'invalid_choice' }
  | { kind: 'max_items'; max: number }

type ScriptOptionsValidationResult =
  | {
      ok: true
      payload: Record<string, Value>
    }
  | {
      ok: false
      fieldErrors: Record<string, ScriptOptionValidationIssue>
      payloadTooLarge: boolean
    }

interface ScriptOptionFieldGroup {
  group: string | null
  fields: ScriptOptionField_Serialize[]
}

const utf8Encoder = new TextEncoder()

/** Deep structural equality over JSON values matching Rust `json_values_equal`. */
function jsonValuesEqual(
  left: Value | undefined,
  right: Value | undefined,
): boolean {
  if (left === right) {
    return true
  }
  if (left === undefined || right === undefined) {
    return false
  }
  if (left === null || right === null) {
    return false
  }
  if (typeof left === 'number' && typeof right === 'number') {
    return Object.is(left === 0 ? 0 : left, right === 0 ? 0 : right)
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) {
      return false
    }
    if (left.length !== right.length) {
      return false
    }
    return left.every((item, idx) => jsonValuesEqual(item, right[idx]))
  }
  if (typeof left === 'object' && typeof right === 'object') {
    const leftKeys = Object.keys(left).sort()
    const rightKeys = Object.keys(right).sort()
    if (leftKeys.length !== rightKeys.length) {
      return false
    }
    return leftKeys.every(
      (key, idx) =>
        key === rightKeys[idx] &&
        jsonValuesEqual(
          (left as Record<string, Value>)[key],
          (right as Record<string, Value>)[key],
        ),
    )
  }
  return false
}

/** Returns a defensive copy of a JSON value. */
function cloneJsonValue<T extends Value | undefined>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonValue(item)) as T
  }
  const copy: Record<string, Value> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) {
      copy[key] = cloneJsonValue(entry)
    }
  }
  return copy as T
}

/** Extracts a field's declared `default` as a cloned JSON `Value`, if present. */
function getFieldDefaultValue(
  field: ScriptOptionField_Serialize,
): Value | undefined {
  switch (field.type) {
    case 'boolean':
      return field.default
    case 'string':
      return field.default
    case 'number':
      return field.default ?? undefined
    case 'select':
      return field.default
    case 'multiselect':
      return field.default ? [...field.default] : undefined
    case 'string_list':
      return field.default ? [...field.default] : undefined
  }
}

/**
 * Builds the initial controlled form draft from `manifest` and resolved
 * `effectiveValues` returned by `get_script_transform_options`.
 */
export function buildInitialOptionDraft(
  manifest: ScriptManifest_Serialize,
  effectiveValues: Record<string, Value>,
): ScriptOptionDraftValues {
  const draft: ScriptOptionDraftValues = {}
  for (const field of manifest.options) {
    if (
      Object.hasOwn(effectiveValues, field.key) &&
      effectiveValues[field.key] !== undefined
    ) {
      draft[field.key] = cloneJsonValue(effectiveValues[field.key])
    } else {
      const fallback = getFieldDefaultValue(field)
      if (fallback !== undefined) {
        draft[field.key] = fallback
      }
    }
  }
  return draft
}

/**
 * Resolves the effective key-value context used when evaluating declarative
 * `visible_when` rules across sibling fields.
 */
export function resolveOptionVisibilityContext(
  fields: readonly ScriptOptionField_Serialize[],
  draft: ScriptOptionDraftValues,
): Record<string, Value> {
  const context: Record<string, Value> = {}
  for (const field of fields) {
    const current = draft[field.key]
    if (current !== undefined) {
      context[field.key] = current
      continue
    }
    const fallback = getFieldDefaultValue(field)
    if (fallback !== undefined) {
      context[field.key] = fallback
    }
  }
  return context
}

/**
 * Pure declarative `visible_when` evaluator (`equals` or `one_of`).
 * Never invokes callbacks or dynamic expressions.
 */
export function isScriptOptionVisible(
  field: ScriptOptionField_Serialize,
  visibilityContext: Record<string, Value>,
): boolean {
  const condition = field.visible_when
  if (!condition) {
    return true
  }
  if (!Object.hasOwn(visibilityContext, condition.field)) {
    return false
  }
  const actual = visibilityContext[condition.field]
  if ('equals' in condition && condition.equals !== undefined) {
    return jsonValuesEqual(actual, condition.equals)
  }
  if ('one_of' in condition && Array.isArray(condition.one_of)) {
    return condition.one_of.some((candidate) =>
      jsonValuesEqual(actual, candidate),
    )
  }
  return false
}

/**
 * Groups option fields by `field.group` while preserving first-seen group order
 * and exact field declaration order within each group.
 */
export function groupScriptOptionFields(
  fields: readonly ScriptOptionField_Serialize[],
): ScriptOptionFieldGroup[] {
  const groups: ScriptOptionFieldGroup[] = []
  const byName = new Map<string, ScriptOptionFieldGroup>()

  for (const field of fields) {
    const normalizedGroup = field.group?.trim() ? field.group.trim() : null
    const mapKey =
      normalizedGroup === null ? '__ungrouped__' : `g:${normalizedGroup}`
    const existing = byName.get(mapKey)
    if (existing) {
      existing.fields.push(field)
    } else {
      const created: ScriptOptionFieldGroup = {
        group: normalizedGroup,
        fields: [field],
      }
      byName.set(mapKey, created)
      groups.push(created)
    }
  }

  return groups
}

function hasChoice(
  choices: readonly ScriptOptionChoice_Serialize[],
  value: string,
): boolean {
  return choices.some((choice) => choice.value === value)
}

/**
 * Serializes the current draft into the `BTreeMap<String, Value>` payload sent
 * to `set_script_transform_options`.
 */
export function serializeOptionDraftForSave(
  manifest: ScriptManifest_Serialize,
  draft: ScriptOptionDraftValues,
): Record<string, Value> {
  const output: Record<string, Value> = {}

  for (const field of manifest.options) {
    const raw = draft[field.key]
    if (raw === undefined) {
      continue
    }

    switch (field.type) {
      case 'boolean': {
        if (typeof raw === 'boolean') {
          output[field.key] = raw
        }
        break
      }
      case 'string': {
        if (typeof raw === 'string') {
          if (
            raw.length === 0 &&
            !field.required &&
            field.default === undefined
          ) {
            continue
          }
          output[field.key] = raw
        }
        break
      }
      case 'number': {
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          output[field.key] = Object.is(raw, -0) ? 0 : raw
        }
        break
      }
      case 'select': {
        if (typeof raw === 'string') {
          if (
            raw.length === 0 &&
            !hasChoice(field.options, '') &&
            !field.required &&
            field.default === undefined
          ) {
            continue
          }
          output[field.key] = raw
        }
        break
      }
      case 'multiselect':
      case 'string_list': {
        if (Array.isArray(raw)) {
          output[field.key] = raw.filter(
            (item): item is string => typeof item === 'string',
          )
        }
        break
      }
    }
  }

  return output
}

/** Checks whether two option drafts produce identical normalized payloads. */
export function areOptionDraftsEqual(
  manifest: ScriptManifest_Serialize,
  left: ScriptOptionDraftValues,
  right: ScriptOptionDraftValues,
): boolean {
  return jsonValuesEqual(
    serializeOptionDraftForSave(manifest, left),
    serializeOptionDraftForSave(manifest, right),
  )
}

function unicodeCharCount(text: string): number {
  return Array.from(text).length
}

function matchesOptionRegex(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, 'u').test(text)
  } catch {
    try {
      return new RegExp(pattern).test(text)
    } catch {
      return false
    }
  }
}

/**
 * Validates `draft` against `manifest` (mirroring Rust `validate_script_options`),
 * producing structured per-field issues for localized inline error display.
 */
export function validateOptionDraft(
  manifest: ScriptManifest_Serialize,
  draft: ScriptOptionDraftValues,
  rawNumberInputs?: Readonly<Record<string, string>>,
): ScriptOptionsValidationResult {
  const fieldErrors: Record<string, ScriptOptionValidationIssue> = {}
  const visibilityContext = resolveOptionVisibilityContext(
    manifest.options,
    draft,
  )
  const payload = serializeOptionDraftForSave(manifest, draft)

  for (const field of manifest.options) {
    const isVisible = isScriptOptionVisible(field, visibilityContext)
    const enforceRequired = field.required && isVisible

    if (field.type === 'number' && rawNumberInputs) {
      const rawText = rawNumberInputs[field.key]
      if (rawText !== undefined && rawText.trim().length > 0) {
        const parsed = Number(rawText)
        if (!Number.isFinite(parsed)) {
          fieldErrors[field.key] = { kind: 'number' }
          continue
        }
      }
    }

    const value = Object.hasOwn(payload, field.key)
      ? payload[field.key]
      : undefined

    if (value === undefined) {
      if (enforceRequired && getFieldDefaultValue(field) === undefined) {
        fieldErrors[field.key] = { kind: 'required' }
      }
      continue
    }

    switch (field.type) {
      case 'boolean': {
        if (typeof value !== 'boolean') {
          fieldErrors[field.key] = { kind: 'required' }
        }
        break
      }
      case 'string': {
        if (typeof value !== 'string') {
          fieldErrors[field.key] = { kind: 'required' }
          break
        }
        if (enforceRequired && value.length === 0) {
          fieldErrors[field.key] = { kind: 'required' }
          break
        }
        const len = unicodeCharCount(value)
        if (field.min_length != null && len < field.min_length) {
          fieldErrors[field.key] = {
            kind: 'min_length',
            min: field.min_length,
          }
          break
        }
        if (field.max_length != null && len > field.max_length) {
          fieldErrors[field.key] = {
            kind: 'max_length',
            max: field.max_length,
          }
          break
        }
        if (field.pattern && !matchesOptionRegex(field.pattern, value)) {
          fieldErrors[field.key] = {
            kind: 'pattern',
            pattern: field.pattern,
          }
        }
        break
      }
      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          fieldErrors[field.key] = { kind: 'number' }
          break
        }
        if (field.integer && !Number.isInteger(value)) {
          fieldErrors[field.key] = { kind: 'integer' }
          break
        }
        if (field.min != null && value < field.min) {
          fieldErrors[field.key] = { kind: 'min', min: field.min }
          break
        }
        if (field.max != null && value > field.max) {
          fieldErrors[field.key] = { kind: 'max', max: field.max }
        }
        break
      }
      case 'select': {
        if (typeof value !== 'string' || !hasChoice(field.options, value)) {
          fieldErrors[field.key] = { kind: 'invalid_choice' }
        }
        break
      }
      case 'multiselect': {
        if (!Array.isArray(value)) {
          fieldErrors[field.key] = { kind: 'invalid_choice' }
          break
        }
        if (enforceRequired && value.length === 0) {
          fieldErrors[field.key] = { kind: 'required' }
          break
        }
        const allValid = value.every(
          (item) => typeof item === 'string' && hasChoice(field.options, item),
        )
        if (!allValid) {
          fieldErrors[field.key] = { kind: 'invalid_choice' }
        }
        break
      }
      case 'string_list': {
        if (!Array.isArray(value)) {
          fieldErrors[field.key] = { kind: 'required' }
          break
        }
        if (enforceRequired && value.length === 0) {
          fieldErrors[field.key] = { kind: 'required' }
          break
        }
        if (field.max_items != null && value.length > field.max_items) {
          fieldErrors[field.key] = {
            kind: 'max_items',
            max: field.max_items,
          }
        }
        break
      }
    }
  }

  const serializedBytes = utf8Encoder.encode(JSON.stringify(payload)).byteLength
  const payloadTooLarge = serializedBytes > SCRIPT_OPTIONS_MAX_JSON_BYTES

  if (Object.keys(fieldErrors).length > 0 || payloadTooLarge) {
    return {
      ok: false,
      fieldErrors,
      payloadTooLarge,
    }
  }

  return {
    ok: true,
    payload,
  }
}
