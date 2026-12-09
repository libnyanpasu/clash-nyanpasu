import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convertClashConfigSchema, type JsonSchema } from './schema-to-dts.ts'

const SCHEMA: JsonSchema & { definitions: Record<string, JsonSchema> } = {
  title: 'Config',
  type: 'object',
  additionalProperties: true,
  definitions: {
    mode: {
      enum: ['rule', 'global'],
      markdownEnumDescriptions: ['By rules', 'All'],
    },
    dns: {
      type: 'object',
      title: 'DNS',
      description: 'Resolver settings',
      properties: {
        enable: { type: 'boolean', default: true, title: 'Enable' },
        'enhanced-mode': { $ref: '#/definitions/mode', title: 'Mode' },
        nameserver: { type: 'array', items: { type: 'string' } },
      },
    },
    rule: {
      type: 'string',
      anyOf: [{ title: 'Domain' }],
    },
    proxy: {
      anyOf: [
        {
          allOf: [
            { type: 'object', properties: { type: { const: 'ss' } } },
            { $ref: '#/definitions/ss' },
          ],
        },
      ],
    },
    ss: {
      type: 'object',
      properties: { cipher: { type: 'string' }, port: { type: 'integer' } },
    },
    node: {
      type: 'object',
      properties: { next: { $ref: '#/definitions/node' } },
    },
  },
  allOf: [
    { type: 'object', properties: { dns: { $ref: '#/definitions/dns' } } },
    {
      type: 'object',
      properties: {
        rules: { type: 'array', items: { $ref: '#/definitions/rule' } },
        proxies: { type: 'array', items: { $ref: '#/definitions/proxy' } },
        tree: { $ref: '#/definitions/node' },
        'mixed-port': { type: 'integer', description: 'Mixed port' },
      },
    },
  ],
}

test('lists the top-level keys in schema order with their documentation', () => {
  const { keys } = convertClashConfigSchema(SCHEMA)

  assert.deepEqual(
    keys.map(({ key }) => key),
    ['dns', 'rules', 'proxies', 'tree', 'mixed-port'],
  )
  assert.equal(keys[0].description, 'DNS\n\nResolver settings')
  assert.equal(keys[4].description, 'Mixed port')
})

test('declares one global ClashConfig with permissive, optional properties', () => {
  const { dts } = convertClashConfigSchema(SCHEMA)

  assert.match(dts, /^\/\*\*\n \* Config\n \*\/\ntype ClashConfig = /)
  assert.match(dts, /dns\?: ClashDns/)
  assert.match(dts, /"mixed-port"\?: number/)
  assert.match(dts, /\{ \[key: string\]: unknown \}\n/)
  assert.doesNotMatch(dts, /\b(?:import|export)\b/)
})

test('converts property types, enums, defaults and documentation', () => {
  const { dts } = convertClashConfigSchema(SCHEMA)

  assert.match(dts, /enable\?: boolean/)
  assert.match(dts, /\* @default `true`/)
  assert.match(dts, /nameserver\?: Array<string>/)
  assert.match(dts, /type ClashMode = "rule" \| "global"/)
  assert.match(dts, /"enhanced-mode"\?: ClashMode/)
  assert.match(dts, /- `rule`: By rules/)
})

test('keeps constraint-only alternatives as the own type', () => {
  const { dts } = convertClashConfigSchema(SCHEMA)

  assert.match(dts, /type ClashRule = string\n/)
})

test('turns discriminated alternatives into a union of intersections', () => {
  const { dts } = convertClashConfigSchema(SCHEMA)

  assert.match(dts, /type ClashProxy = \(\{\ntype\?: "ss"\n\}\) & \(ClashSs\)/)
  assert.match(dts, /port\?: number/)
})

test('declares a recursive reference once instead of expanding it', () => {
  const { dts } = convertClashConfigSchema(SCHEMA)

  assert.match(dts, /next\?: ClashNode/)
  assert.equal(dts.match(/^type ClashNode =/gm)?.length, 1)
})

test('escapes comment terminators in documentation', () => {
  const { dts } = convertClashConfigSchema({
    type: 'object',
    allOf: [
      {
        type: 'object',
        properties: { a: { type: 'string', description: 'ends */ here' } },
      },
    ],
  })

  assert.match(dts, /ends \*\\\/ here/)
})

test('rejects references it cannot resolve', () => {
  assert.throws(
    () =>
      convertClashConfigSchema({
        allOf: [{ properties: { a: { $ref: '#/definitions/missing' } } }],
      }),
    /Unresolved \$ref/,
  )
})
