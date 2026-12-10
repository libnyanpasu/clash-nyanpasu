import { describe, expect, test } from 'vitest'
import type { ScriptManifest_Serialize } from '@nyanpasu/rpc/types'
import {
  areOptionDraftsEqual,
  buildInitialOptionDraft,
  groupScriptOptionFields,
  isScriptOptionVisible,
  resolveOptionVisibilityContext,
  SCRIPT_OPTIONS_MAX_JSON_BYTES,
  serializeOptionDraftForSave,
  validateOptionDraft,
} from '../src/pages/(main)/main/profiles/_modules/script-options-utils'

const fullManifest: ScriptManifest_Serialize = {
  meta: {
    name: 'Policy Engine',
    version: '2.0.0',
  },
  options: [
    {
      key: 'enabled',
      label: 'Enabled',
      group: 'General',
      required: false,
      type: 'boolean',
      default: true,
    },
    {
      key: 'mode',
      label: 'Routing Mode',
      group: 'General',
      required: false,
      visible_when: { field: 'enabled', equals: true },
      type: 'select',
      default: 'balanced',
      options: [
        { label: 'Balanced', value: 'balanced' },
        { label: 'Strict', value: 'strict' },
      ],
    },
    {
      key: 'apiKey',
      label: 'API Key',
      group: 'Auth',
      required: true,
      visible_when: { field: 'mode', one_of: ['strict'] },
      type: 'string',
      multiline: false,
      secret: true,
      min_length: 4,
      max_length: 16,
      pattern: '^sk-[a-zA-Z0-9]+$',
    },
    {
      key: 'timeoutSec',
      label: 'Timeout',
      required: false,
      type: 'number',
      default: 10,
      min: 1,
      max: 60,
      step: 1,
      integer: true,
    },
    {
      key: 'regions',
      label: 'Regions',
      group: 'General',
      required: true,
      type: 'multiselect',
      default: ['hk'],
      options: [
        { label: 'Hong Kong', value: 'hk' },
        { label: 'Japan', value: 'jp' },
      ],
    },
    {
      key: 'bypass',
      label: 'Bypass Domains',
      required: false,
      type: 'string_list',
      default: ['+.lan'],
      max_items: 2,
    },
  ],
}

describe('declarative script options pure helpers', () => {
  test('builds initial draft, groups fields in first-seen order, and evaluates visible_when', () => {
    const draft = buildInitialOptionDraft(fullManifest, {
      enabled: true,
      mode: 'balanced',
      timeoutSec: 10,
      regions: ['hk'],
      bypass: ['+.lan'],
    })

    expect(draft).toEqual({
      enabled: true,
      mode: 'balanced',
      timeoutSec: 10,
      regions: ['hk'],
      bypass: ['+.lan'],
    })

    const groups = groupScriptOptionFields(fullManifest.options)
    expect(groups.map((item) => item.group)).toEqual(['General', 'Auth', null])
    expect(groups[0]?.fields.map((f) => f.key)).toEqual([
      'enabled',
      'mode',
      'regions',
    ])

    const ctxBalanced = resolveOptionVisibilityContext(
      fullManifest.options,
      draft,
    )
    expect(isScriptOptionVisible(fullManifest.options[1]!, ctxBalanced)).toBe(
      true,
    )
    expect(isScriptOptionVisible(fullManifest.options[2]!, ctxBalanced)).toBe(
      false,
    )

    const ctxStrict = resolveOptionVisibilityContext(fullManifest.options, {
      ...draft,
      mode: 'strict',
    })
    expect(isScriptOptionVisible(fullManifest.options[2]!, ctxStrict)).toBe(
      true,
    )
  })

  test('skips required enforcement on hidden fields and enforces required/pattern/length when visible', () => {
    const baseDraft = buildInitialOptionDraft(fullManifest, {})

    // `apiKey` is required, but hidden when `mode === 'balanced'` -> valid!
    const validWhenHidden = validateOptionDraft(fullManifest, baseDraft)
    expect(validWhenHidden.ok).toBe(true)

    // Switch `mode` to `'strict'` -> `apiKey` becomes visible and required.
    const missingRequired = validateOptionDraft(fullManifest, {
      ...baseDraft,
      mode: 'strict',
    })
    expect(missingRequired.ok).toBe(false)
    if (!missingRequired.ok) {
      expect(missingRequired.fieldErrors.apiKey).toEqual({ kind: 'required' })
    }

    // Too short string (< 4 chars).
    const tooShort = validateOptionDraft(fullManifest, {
      ...baseDraft,
      mode: 'strict',
      apiKey: 'sk-',
    })
    expect(tooShort.ok).toBe(false)
    if (!tooShort.ok) {
      expect(tooShort.fieldErrors.apiKey).toEqual({
        kind: 'min_length',
        min: 4,
      })
    }

    // Pattern mismatch.
    const badPattern = validateOptionDraft(fullManifest, {
      ...baseDraft,
      mode: 'strict',
      apiKey: 'bad_token!',
    })
    expect(badPattern.ok).toBe(false)
    if (!badPattern.ok) {
      expect(badPattern.fieldErrors.apiKey).toEqual({
        kind: 'pattern',
        pattern: '^sk-[a-zA-Z0-9]+$',
      })
    }

    // Matching pattern succeeds.
    const validStrict = validateOptionDraft(fullManifest, {
      ...baseDraft,
      mode: 'strict',
      apiKey: 'sk-abc123',
    })
    expect(validStrict).toEqual({
      ok: true,
      payload: {
        enabled: true,
        mode: 'strict',
        apiKey: 'sk-abc123',
        timeoutSec: 10,
        regions: ['hk'],
        bypass: ['+.lan'],
      },
    })
  })

  test('validates integer/min/max number constraints, multiselect/string_list limits, and 64 KiB budget', () => {
    const baseDraft = buildInitialOptionDraft(fullManifest, {})

    const nonInteger = validateOptionDraft(fullManifest, {
      ...baseDraft,
      timeoutSec: 2.5,
    })
    expect(nonInteger.ok).toBe(false)
    if (!nonInteger.ok) {
      expect(nonInteger.fieldErrors.timeoutSec).toEqual({ kind: 'integer' })
    }

    const outOfRange = validateOptionDraft(fullManifest, {
      ...baseDraft,
      timeoutSec: 120,
    })
    expect(outOfRange.ok).toBe(false)
    if (!outOfRange.ok) {
      expect(outOfRange.fieldErrors.timeoutSec).toEqual({
        kind: 'max',
        max: 60,
      })
    }

    const tooManyItems = validateOptionDraft(fullManifest, {
      ...baseDraft,
      bypass: ['a.com', 'b.com', 'c.com'],
    })
    expect(tooManyItems.ok).toBe(false)
    if (!tooManyItems.ok) {
      expect(tooManyItems.fieldErrors.bypass).toEqual({
        kind: 'max_items',
        max: 2,
      })
    }

    expect(
      areOptionDraftsEqual(fullManifest, baseDraft, { ...baseDraft }),
    ).toBe(true)
    expect(
      serializeOptionDraftForSave(fullManifest, {
        ...baseDraft,
        timeoutSec: -0,
      }).timeoutSec,
    ).toBe(0)

    const largeManifest: ScriptManifest_Serialize = {
      options: [
        {
          key: 'blob',
          label: 'Large Text',
          required: false,
          type: 'string',
          multiline: true,
          secret: false,
        },
      ],
    }
    const oversized = validateOptionDraft(largeManifest, {
      blob: 'x'.repeat(SCRIPT_OPTIONS_MAX_JSON_BYTES + 32),
    })
    expect(oversized.ok).toBe(false)
    if (!oversized.ok) {
      expect(oversized.payloadTooLarge).toBe(true)
    }
  })
})
