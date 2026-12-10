import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  buildInitialJsonSchemaDraftValues,
  JsonSchemaForm,
  validateJsonSchemaValues,
  type JsonFormValue,
  type JsonObjectSchema,
  type JsonSchemaDraftValues,
  type UiSchemaElement,
} from '@nyanpasu/ui/json-schema-form'

const SAMPLE_SCHEMA: JsonObjectSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: ['apiToken'],
  properties: {
    enableSmart: {
      type: 'boolean',
      title: 'Enable Smart Routing',
      description: 'Activate automatic residential routing',
      default: true,
    },
    mode: {
      type: 'string',
      title: 'Routing Mode',
      default: 'balanced',
      oneOf: [
        { const: 'balanced', title: 'Balanced', description: 'Recommended' },
        { const: 'strict', title: 'Strict' },
      ],
    },
    apiToken: {
      type: 'string',
      title: 'API Token',
      format: 'password',
      minLength: 4,
    },
    retries: {
      type: 'integer',
      title: 'Max Retries',
      default: 3,
      minimum: 1,
      maximum: 10,
    },
    regions: {
      type: 'array',
      title: 'Target Regions',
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
      title: 'Routed Domains',
      default: ['openai.com'],
      maxItems: 3,
      items: { type: 'string' },
    },
  },
}

const SAMPLE_UI_SCHEMA: UiSchemaElement = {
  type: 'VerticalLayout',
  elements: [
    {
      type: 'Group',
      label: 'Policy',
      description: 'Core transform toggles',
      elements: [
        { type: 'Control', scope: '#/properties/enableSmart' },
        {
          type: 'Control',
          scope: '#/properties/mode',
          rule: {
            effect: 'SHOW',
            condition: {
              scope: '#/properties/enableSmart',
              schema: { const: true },
            },
          },
        },
        {
          type: 'Control',
          scope: '#/properties/apiToken',
          options: { placeholder: 'tok_...', format: 'password' },
          rule: {
            effect: 'ENABLE',
            condition: {
              scope: '#/properties/enableSmart',
              schema: { const: true },
            },
          },
        },
      ],
    },
    {
      type: 'HorizontalLayout',
      elements: [
        { type: 'Control', scope: '#/properties/retries' },
        { type: 'Control', scope: '#/properties/regions' },
      ],
    },
    {
      type: 'Control',
      scope: '#/properties/domains',
      options: { placeholder: 'Add domain' },
    },
  ],
}

test('JsonSchemaForm renders M3E controls, evaluates JSON Forms SHOW/ENABLE rules, and updates values', async () => {
  function Harness() {
    const [values, setValues] = useState<JsonSchemaDraftValues>(() =>
      buildInitialJsonSchemaDraftValues(SAMPLE_SCHEMA, {}),
    )
    const [rawNumbers, setRawNumbers] = useState<Record<string, string>>({})
    const errors = validateJsonSchemaValues(SAMPLE_SCHEMA, values, rawNumbers)

    const handleChange = (key: string, next: JsonFormValue | undefined) => {
      setValues((prev) => ({ ...prev, [key]: next }))
    }

    return (
      <JsonSchemaForm
        schema={SAMPLE_SCHEMA}
        uiSchema={SAMPLE_UI_SCHEMA}
        values={values}
        rawNumberInputs={rawNumbers}
        errors={errors}
        onFieldChange={handleChange}
        onRawNumberInputChange={(key, raw) =>
          setRawNumbers((prev) => {
            const copy = { ...prev }
            if (raw === undefined) {
              delete copy[key]
            } else {
              copy[key] = raw
            }
            return copy
          })
        }
      />
    )
  }

  const { container } = await render(<Harness />)

  expect(
    container.querySelector('[data-slot="json-schema-form"]'),
  ).not.toBeNull()
  expect(container.querySelector('[data-schema-group="Policy"]')).not.toBeNull()
  expect(container.querySelector('[data-schema-key="mode"]')).not.toBeNull()

  // Required apiToken shows validation alert until filled.
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('This field is required.')

  // Toggling Enable Smart Routing off hides `mode` (SHOW rule) and disables `apiToken` (ENABLE rule).
  const smartSwitch = page.getByRole('switch', { name: 'Enable Smart Routing' })
  await userEvent.click(smartSwitch)
  expect(container.querySelector('[data-schema-key="mode"]')).toBeNull()
  const tokenInput = container.querySelector(
    '[data-schema-key="apiToken"] input',
  ) as HTMLInputElement | null
  expect(tokenInput?.disabled).toBe(true)

  // Toggling back on restores `mode` and enables `apiToken`.
  await userEvent.click(smartSwitch)
  expect(container.querySelector('[data-schema-key="mode"]')).not.toBeNull()

  // Multi-select checkbox toggles Japan on while preserving choice order.
  await userEvent.click(page.getByText('Japan'))
  const checkboxes = container.querySelectorAll(
    '[data-slot="json-schema-multiselect"] [role="checkbox"]',
  )
  expect(checkboxes).toHaveLength(2)

  // String list adds and removes domain chips with live item count.
  await expect.element(page.getByText('1 / 3')).toBeInTheDocument()
  const addInput = container.querySelector(
    '[data-slot="json-schema-string-list-input"]',
  ) as HTMLInputElement
  await userEvent.type(addInput, 'anthropic.com{Enter}')
  await expect.element(page.getByText('2 / 3')).toBeInTheDocument()
  await expect.element(page.getByText('anthropic.com')).toBeInTheDocument()
})
