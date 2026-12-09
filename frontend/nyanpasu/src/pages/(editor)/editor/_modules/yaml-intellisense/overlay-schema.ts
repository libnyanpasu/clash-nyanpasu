import {
  FILTER_EXPR_DOC,
  FILTER_MERGE_DOC,
  FILTER_OVERRIDE_DOC,
  FILTER_PREDICATE_DOC,
  FILTER_REMOVE_DOC,
  FILTER_WHEN_DOC,
  OVERLAY_DIRECTIVE_DOCS,
  type OverlayDirective,
} from './overlay-docs'
import {
  createSchemaIndex,
  describeSchema,
  type JsonSchema,
  type SchemaPath,
} from './schema-index'

export const CLASH_SCHEMA_URI = 'nyanpasu://schemas/clash.json'
export const OVERLAY_SCHEMA_URI = 'nyanpasu://schemas/overlay.json'

/**
 * The paths a directive is declared for as a real property, so the YAML
 * language service completes its key. Any other path is accepted by the
 * pattern properties and completed by the overlay completion provider.
 */
export const EXPLICIT_PATHS: Record<OverlayDirective, readonly string[]> = {
  prepend: [
    'rules',
    'proxies',
    'proxy-groups',
    'listeners',
    'dns.nameserver',
    'dns.fallback',
    'dns.fake-ip-filter',
    'dns.default-nameserver',
    'dns.proxy-server-nameserver',
    'dns.direct-nameserver',
    'tun.dns-hijack',
    'tun.route-address',
    'tun.route-exclude-address',
  ],
  append: [
    'rules',
    'proxies',
    'proxy-groups',
    'listeners',
    'dns.nameserver',
    'dns.fallback',
    'dns.fake-ip-filter',
    'dns.default-nameserver',
    'dns.proxy-server-nameserver',
    'dns.direct-nameserver',
    'tun.dns-hijack',
    'tun.route-address',
    'tun.route-exclude-address',
  ],
  override: [
    'dns',
    'tun',
    'sniffer',
    'hosts',
    'ntp',
    'tls',
    'profile',
    'experimental',
    'proxies',
    'proxy-groups',
    'proxy-providers',
    'rule-providers',
    'sub-rules',
    'rules',
    'listeners',
    'tunnels',
    'dns.nameserver',
    'dns.fallback',
    'dns.fake-ip-filter',
    'dns.nameserver-policy',
  ],
  filter: [
    'proxies',
    'proxy-groups',
    'rules',
    'listeners',
    'dns.nameserver',
    'dns.fallback',
    'dns.fake-ip-filter',
  ],
}

/** The `prepend-*` / `append-*` spellings the runtime still accepts. */
const LEGACY_FIELDS = [
  'rules',
  'rule-providers',
  'proxies',
  'proxy-providers',
  'proxy-groups',
] as const

const PATH_PATTERN = '[-a-zA-Z0-9_]+(\\.[-a-zA-Z0-9_]+)*'

export const explicitKey = (directive: OverlayDirective, path: string) =>
  `${directive}__${path}`

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const FILTER_DEFINITION = 'nyanpasu-overlay-filter'

/**
 * The filter value schema. `items`, the schema of the array's elements,
 * types the replacement of `override` and the mapping of `merge`.
 */
function filterSchema(items?: JsonSchema): JsonSchema {
  const when: JsonSchema = {
    type: 'string',
    title: '条件(Lua 表达式)',
    markdownDescription: FILTER_WHEN_DOC,
  }
  return {
    anyOf: [
      {
        type: 'string',
        title: 'Lua 谓词',
        markdownDescription: FILTER_PREDICATE_DOC,
      },
      {
        type: 'object',
        title: 'when + expr',
        required: ['when', 'expr'],
        properties: {
          when,
          expr: {
            type: 'string',
            title: '改写表达式(Lua)',
            markdownDescription: FILTER_EXPR_DOC,
          },
        },
      },
      {
        type: 'object',
        title: 'when + override',
        required: ['when', 'override'],
        properties: {
          when,
          override: {
            ...items,
            title: '替换为',
            markdownDescription: FILTER_OVERRIDE_DOC,
          },
        },
      },
      {
        type: 'object',
        title: 'when + merge',
        required: ['when', 'merge'],
        properties: {
          when,
          merge: {
            ...items,
            type: 'object',
            title: '合并',
            markdownDescription: FILTER_MERGE_DOC,
          },
        },
      },
      {
        type: 'object',
        title: 'when + remove',
        required: ['when', 'remove'],
        properties: {
          when,
          remove: {
            type: 'array',
            title: '删除',
            markdownDescription: FILTER_REMOVE_DOC,
            items: {
              anyOf: [
                { type: 'integer', title: '数组下标' },
                { type: 'string', title: '点路径' },
              ],
            },
          },
        },
      },
    ],
  }
}

const ANNOTATIONS = new Set([
  'title',
  'description',
  'markdownDescription',
  'default',
  'deprecationMessage',
])

/** A copy of a property schema that keeps its shape and drops its documentation. */
const valueSchema = (target: SchemaPath): JsonSchema =>
  Object.fromEntries(
    Object.entries(target.schema).filter(
      ([keyword]) => !ANNOTATIONS.has(keyword),
    ),
  )

/** The value schema of a directive aimed at `target`. */
function directiveValue(
  directive: OverlayDirective,
  target: SchemaPath,
  title: string,
): JsonSchema {
  switch (directive) {
    case 'prepend':
    case 'append':
      return target.schema.$ref || target.schema.type
        ? { ...valueSchema(target), title }
        : { type: 'array', title }
    case 'override':
      return { ...valueSchema(target), title }
    case 'filter': {
      const filter = filterSchema(target.items)
      return {
        title,
        anyOf: [filter, { type: 'array', items: filter }],
      }
    }
  }
}

/**
 * The Overlay (`*.merge.yaml`) schema, built on the Clash schema so a bare
 * key keeps its full completion and validation.
 *
 * The runtime does not validate a directive's path against any schema, so the
 * schema stays permissive (`additionalProperties`) and the pattern properties
 * accept any dotted path. What it adds is documentation, the key completion of
 * the common directives, and typed values for them.
 */
export function buildOverlaySchema(clash: JsonSchema): JsonSchema {
  const { byPath } = createSchemaIndex(clash)
  const properties: Record<string, JsonSchema> = {}

  for (const [directive, paths] of Object.entries(EXPLICIT_PATHS) as [
    OverlayDirective,
    readonly string[],
  ][]) {
    for (const path of paths) {
      const target = byPath.get(path)
      if (!target) {
        throw new Error(`The Clash schema has no \`${path}\` for ${directive}`)
      }
      const targetTitle =
        describeSchema(clash, target.schema).split('\n\n')[0] || path
      properties[explicitKey(directive, path)] = directiveValue(
        directive,
        target,
        `${OVERLAY_DIRECTIVE_DOCS[directive].title}：${targetTitle}`,
      )
    }
  }

  for (const directive of ['prepend', 'append'] as const) {
    for (const field of LEGACY_FIELDS) {
      const target = byPath.get(field)!
      properties[`${directive}-${field}`] = {
        ...valueSchema(target),
        title: `${OVERLAY_DIRECTIVE_DOCS[directive].title}：${field}`,
        deprecationMessage: `v1.6.0 已弃用(使用${explicitKey(directive, field)}代替)`,
      }
    }
  }

  const excluded = (directive: OverlayDirective) =>
    `(?!(?:${EXPLICIT_PATHS[directive].map(escapeRegExp).join('|')})$)`
  const patternProperties: Record<string, JsonSchema> = {}
  for (const directive of ['prepend', 'append'] as const) {
    patternProperties[`^${directive}__${excluded(directive)}${PATH_PATTERN}$`] =
      {
        type: 'array',
        title: `${OVERLAY_DIRECTIVE_DOCS[directive].title}：任意数组字段`,
      }
  }
  patternProperties[`^override__${excluded('override')}${PATH_PATTERN}$`] = {
    title: `${OVERLAY_DIRECTIVE_DOCS.override.title}：任意已有字段`,
  }
  patternProperties[`^filter__${excluded('filter')}${PATH_PATTERN}$`] = {
    title: `${OVERLAY_DIRECTIVE_DOCS.filter.title}：任意数组字段`,
    anyOf: [
      { $ref: `#/definitions/${FILTER_DEFINITION}` },
      {
        type: 'array',
        items: { $ref: `#/definitions/${FILTER_DEFINITION}` },
      },
    ],
  }

  return {
    $schema: 'http://json-schema.org/draft-07/schema',
    $id: OVERLAY_SCHEMA_URI,
    type: 'object',
    title: 'Clash Nyanpasu Overlay',
    additionalProperties: true,
    definitions: {
      ...clash.definitions,
      [FILTER_DEFINITION]: filterSchema(),
    },
    properties,
    patternProperties,
    // Bare keys deep-merge into the configuration, so they take the Clash schema.
    allOf: clash.allOf,
  }
}
