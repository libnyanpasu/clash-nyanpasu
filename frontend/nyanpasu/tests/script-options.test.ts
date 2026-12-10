import { describe, expect, test } from 'vitest'
import {
  areJsonSchemaDraftsEqual,
  buildDefaultUiSchema,
  buildInitialJsonSchemaDraftValues,
  evaluateUiRule,
  parseJsonFormsPropertyScope,
  resolveJsonSchemaEffectiveValues,
  serializeJsonSchemaPayload,
  validateJsonSchemaValues,
  type JsonObjectSchema,
} from '@nyanpasu/ui/json-schema-form'

const TEST_SCHEMA: JsonObjectSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: ['apiToken'],
  properties: {
    zetaEnable: {
      type: 'boolean',
      title: 'Enable Policy',
      default: true,
    },
    alphaMode: {
      type: 'string',
      title: 'Mode',
      default: 'balanced',
      oneOf: [
        { const: 'balanced', title: 'Balanced' },
        { const: 'strict', title: 'Strict' },
      ],
    },
    apiToken: {
      type: 'string',
      title: 'API Token',
      format: 'password',
      minLength: 6,
      maxLength: 32,
      pattern: '^tok_[a-zA-Z0-9]+$',
    },
    retries: {
      type: 'integer',
      title: 'Retries',
      default: 3,
      minimum: 1,
      maximum: 10,
      multipleOf: 1,
    },
    multiplier: {
      type: 'number',
      title: 'Multiplier',
      default: 1.5,
      minimum: 0.5,
      maximum: 5,
      multipleOf: 0.5,
    },
    regions: {
      type: 'array',
      title: 'Regions',
      uniqueItems: true,
      default: ['hk'],
      items: {
        type: 'string',
        oneOf: [
          { const: 'hk', title: 'Hong Kong' },
          { const: 'jp', title: 'Japan' },
        ],
      },
    },
    domains: {
      type: 'array',
      title: 'Domains',
      default: ['openai.com'],
      maxItems: 2,
      items: {
        type: 'string',
        minLength: 3,
      },
    },
  },
}

describe('JSON Schema + JSON Forms uiSchema helpers', () => {
  test('preserves property declaration order in default uiSchema generation', () => {
    expect(parseJsonFormsPropertyScope('#/properties/alphaMode')).toBe(
      'alphaMode',
    )
    expect(parseJsonFormsPropertyScope('#/definitions/alphaMode')).toBeNull()

    const defaultUi = buildDefaultUiSchema(TEST_SCHEMA)
    expect(defaultUi.type).toBe('VerticalLayout')
    if (defaultUi.type === 'VerticalLayout') {
      expect(
        defaultUi.elements.map((el) =>
          el.type === 'Control' ? el.scope : el.type,
        ),
      ).toEqual([
        '#/properties/zetaEnable',
        '#/properties/alphaMode',
        '#/properties/apiToken',
        '#/properties/retries',
        '#/properties/multiplier',
        '#/properties/regions',
        '#/properties/domains',
      ])
    }
  })

  test('evaluates JSON Forms SHOW, HIDE, ENABLE, and DISABLE rules', () => {
    const draft = buildInitialJsonSchemaDraftValues(TEST_SCHEMA, {})
    const effective = resolveJsonSchemaEffectiveValues(TEST_SCHEMA, draft)

    expect(
      evaluateUiRule(
        {
          effect: 'SHOW',
          condition: {
            scope: '#/properties/zetaEnable',
            schema: { const: true },
          },
        },
        effective,
      ),
    ).toEqual({ visible: true, enabled: true })

    expect(
      evaluateUiRule(
        {
          effect: 'HIDE',
          condition: {
            scope: '#/properties/alphaMode',
            schema: { enum: ['balanced'] },
          },
        },
        effective,
      ),
    ).toEqual({ visible: false, enabled: true })

    expect(
      evaluateUiRule(
        {
          effect: 'DISABLE',
          condition: {
            scope: '#/properties/zetaEnable',
            schema: { const: true },
          },
        },
        effective,
      ),
    ).toEqual({ visible: true, enabled: false })
  })

  test('validates required, pattern, integer, multipleOf, choices, and array bounds', () => {
    const initial = buildInitialJsonSchemaDraftValues(TEST_SCHEMA, {})
    expect(validateJsonSchemaValues(TEST_SCHEMA, initial)).toEqual({
      apiToken: { kind: 'required' },
    })

    expect(
      validateJsonSchemaValues(
        TEST_SCHEMA,
        {
          ...initial,
          apiToken: 'bad',
          retries: 2.5,
          multiplier: 1.3,
          domains: ['a.com', 'b.com', 'c.com'],
        },
        {},
      ),
    ).toEqual({
      apiToken: { kind: 'min_length', min: 6 },
      retries: { kind: 'integer' },
      multiplier: { kind: 'multiple_of', step: 0.5 },
      domains: { kind: 'max_items', max: 2 },
    })

    const validDraft = {
      ...initial,
      apiToken: 'tok_abc123',
      retries: 5,
      multiplier: 2.0,
      regions: ['hk', 'jp'],
      domains: ['openai.com', 'anthropic.com'],
    }
    expect(validateJsonSchemaValues(TEST_SCHEMA, validDraft)).toEqual({})
    expect(
      areJsonSchemaDraftsEqual(TEST_SCHEMA, validDraft, { ...validDraft }),
    ).toBe(true)
    expect(serializeJsonSchemaPayload(TEST_SCHEMA, validDraft)).toEqual({
      zetaEnable: true,
      alphaMode: 'balanced',
      apiToken: 'tok_abc123',
      retries: 5,
      multiplier: 2,
      regions: ['hk', 'jp'],
      domains: ['openai.com', 'anthropic.com'],
    })
  })
})
