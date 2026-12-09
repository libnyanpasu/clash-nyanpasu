/** The JSON Schema keywords the Clash Meta schema uses and this converter reads. */
export interface JsonSchema {
  $ref?: string
  type?: string | string[]
  title?: string
  description?: string
  markdownDescription?: string
  deprecationMessage?: string
  default?: unknown
  const?: unknown
  enum?: unknown[]
  markdownEnumDescriptions?: string[]
  properties?: Record<string, JsonSchema>
  additionalProperties?: boolean | JsonSchema
  patternProperties?: Record<string, JsonSchema>
  items?: JsonSchema | JsonSchema[]
  allOf?: JsonSchema[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
}

/** A top-level Clash configuration key and its documentation (Markdown). */
export interface ConfigKey {
  key: string
  description: string
}

export interface ClashConfigTypes {
  /** A global declaration file (no imports or exports) defining `ClashConfig`. */
  dts: string
  keys: ConfigKey[]
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const unique = <T>(items: readonly T[]) => [...new Set(items)]

const pascalCase = (segment: string) =>
  segment
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('')

const propertyKey = (name: string) =>
  IDENTIFIER.test(name) ? name : JSON.stringify(name)

const escapeComment = (text: string) => text.replaceAll('*/', '*\\/')

/** Title and description as one Markdown text, or `undefined` when neither exists. */
const describe = (...schemas: (JsonSchema | undefined)[]) => {
  const pick = (read: (schema: JsonSchema) => string | undefined) =>
    schemas.map((schema) => schema && read(schema)).find(Boolean)
  const title = pick((schema) => schema.title)
  const description = pick(
    (schema) => schema.markdownDescription ?? schema.description,
  )
  const parts = unique([title, description].filter(Boolean) as string[])
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

/**
 * Converts the Clash Meta JSON Schema (`meta-json-schema`) into one global
 * `ClashConfig` type for the script editor, plus the top-level key list.
 *
 * It keeps what completion and hover need: property names, value types, enums,
 * `$ref` reuse and documentation. Conditional keywords (`if`/`then`), `required`
 * and patterns are ignored, so every property is optional and the types are
 * deliberately permissive: a script editor suggests, it does not validate.
 */
export function convertClashConfigSchema(root: JsonSchema): ClashConfigTypes {
  const names = new Map<string, string>()
  const used = new Set<string>(['ClashConfig'])
  const pending: string[] = []

  const resolve = (pointer: string): JsonSchema => {
    if (!pointer.startsWith('#/')) {
      throw new Error(`Unsupported $ref: ${pointer}`)
    }
    let node: unknown = root
    for (const segment of pointer.slice(2).split('/')) {
      node = (node as Record<string, unknown> | undefined)?.[
        segment.replaceAll('~1', '/').replaceAll('~0', '~')
      ]
    }
    if (node == null) {
      throw new Error(`Unresolved $ref: ${pointer}`)
    }
    return node as JsonSchema
  }

  const nameOf = (pointer: string) => {
    let name = names.get(pointer)
    if (name === undefined) {
      const segments = pointer
        .slice(2)
        .split('/')
        .filter((segment) => segment !== 'definitions')
      name = `Clash${segments.map(pascalCase).join('')}`
      if (used.has(name)) {
        throw new Error(`Type name collision for ${pointer}: ${name}`)
      }
      used.add(name)
      names.set(pointer, name)
      pending.push(pointer)
    }
    return name
  }

  const docComment = (schema: JsonSchema, target?: JsonSchema) => {
    const lines = (describe(schema, target) ?? '').split('\n')
    const enumDescriptions = (schema.enum ? schema : target)
      ?.markdownEnumDescriptions
    const values = (schema.enum ? schema : target)?.enum
    if (enumDescriptions && values) {
      lines.push('')
      values.forEach((value, index) => {
        const text = enumDescriptions[index]
        if (text) {
          lines.push(`- \`${String(value)}\`: ${text}`)
        }
      })
    }
    const defaultValue = schema.default ?? target?.default
    if (defaultValue !== undefined) {
      lines.push('', `@default \`${JSON.stringify(defaultValue)}\``)
    }
    const deprecation = schema.deprecationMessage ?? target?.deprecationMessage
    if (deprecation) {
      lines.push('', `@deprecated ${deprecation}`)
    }
    const text = lines.join('\n').trim()
    if (text === '') {
      return ''
    }
    return `/**\n${escapeComment(text)
      .split('\n')
      .map((line) => ` * ${line}`.trimEnd())
      .join('\n')}\n */\n`
  }

  const convertObject = (schema: JsonSchema) => {
    const members: string[] = []
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      const target = property.$ref ? resolve(property.$ref) : undefined
      members.push(
        `${docComment(property, target)}${propertyKey(name)}?: ${convert(property) ?? 'unknown'}`,
      )
    }
    const values = [
      ...Object.values(schema.patternProperties ?? {}),
      ...(typeof schema.additionalProperties === 'object'
        ? [schema.additionalProperties]
        : []),
    ]
    if (values.length > 0) {
      // An index signature must admit every named property's type.
      const valueType =
        members.length > 0
          ? 'unknown'
          : unique(values.map((value) => convert(value) ?? 'unknown')).join(
              ' | ',
            )
      members.push(`[key: string]: ${valueType}`)
    }
    // An object schema without a shape is an open mapping, such as `hosts`.
    if (members.length === 0) {
      members.push('[key: string]: unknown')
    }
    return `{\n${members.join('\n')}\n}`
  }

  /** The type the schema's own keywords give, or `null` without type information. */
  const convertOwn = (schema: JsonSchema): string | null => {
    if (schema.const !== undefined) {
      return JSON.stringify(schema.const)
    }
    if (schema.enum) {
      return unique(schema.enum.map((value) => JSON.stringify(value))).join(
        ' | ',
      )
    }
    const types = [schema.type ?? []].flat()
    const hasShape =
      schema.properties ||
      schema.patternProperties ||
      schema.additionalProperties
    if (types.length === 0 && !hasShape) {
      return null
    }
    const converted = unique(
      (types.length > 0 ? types : ['object']).map((type) => {
        switch (type) {
          case 'string':
            return 'string'
          case 'integer':
          case 'number':
            return 'number'
          case 'boolean':
            return 'boolean'
          case 'null':
            return 'null'
          case 'array': {
            const items = Array.isArray(schema.items)
              ? undefined
              : schema.items && convert(schema.items)
            return `Array<${items ?? 'unknown'}>`
          }
          case 'object':
            return convertObject(schema)
          default:
            return 'unknown'
        }
      }),
    )
    return converted.join(' | ')
  }

  const intersect = (parts: string[]) =>
    parts.length === 1 ? parts[0] : parts.map((part) => `(${part})`).join(' & ')

  const convert = (schema: JsonSchema): string | null => {
    if (schema.$ref) {
      return nameOf(schema.$ref)
    }
    const own = convertOwn(schema)
    const parts = unique(
      [own, ...(schema.allOf ?? []).map(convert)].filter(
        (part): part is string => part !== null,
      ),
    )
    let result = parts.length > 0 ? intersect(parts) : null

    const alternatives = schema.anyOf ?? schema.oneOf
    if (alternatives) {
      // An alternative that only constrains (a pattern, say) keeps the own type.
      const union = unique(
        alternatives
          .map((alternative) => convert(alternative) ?? own)
          .filter((part): part is string => part !== null),
      )
      if (union.length > 0 && !(union.length === 1 && union[0] === own)) {
        const joined = union.join(' | ')
        result =
          own === null && result !== null
            ? intersect([result, `(${joined})`])
            : joined
      }
    }
    return result
  }

  // Properties of a schema, through `allOf` and `$ref`, in schema order.
  const collectProperties = (
    schema: JsonSchema,
    seen = new Set<JsonSchema>(),
  ): Map<string, JsonSchema> => {
    const properties = new Map<string, JsonSchema>()
    if (seen.has(schema)) {
      return properties
    }
    seen.add(schema)
    const sources = [
      schema.$ref ? resolve(schema.$ref) : undefined,
      ...(schema.allOf ?? []),
    ].filter((source): source is JsonSchema => source !== undefined)
    for (const source of sources) {
      for (const [name, property] of collectProperties(source, seen)) {
        if (!properties.has(name)) {
          properties.set(name, property)
        }
      }
    }
    for (const [name, property] of Object.entries(schema.properties ?? {})) {
      if (!properties.has(name)) {
        properties.set(name, property)
      }
    }
    return properties
  }

  const keys: ConfigKey[] = [...collectProperties(root)].map(
    ([key, property]) => ({
      key,
      description:
        describe(
          property,
          property.$ref ? resolve(property.$ref) : undefined,
        ) ?? '',
    }),
  )

  const configType = `${intersect(
    (root.allOf ?? []).map((member) => convert(member) ?? 'unknown'),
  )} & { [key: string]: unknown }`
  const declarations = [`${docComment(root)}type ClashConfig = ${configType}`]
  while (pending.length > 0) {
    const pointer = pending.shift()!
    const schema = resolve(pointer)
    declarations.push(
      `${docComment(schema)}type ${names.get(pointer)} = ${convert(schema) ?? 'unknown'}`,
    )
  }

  return { dts: `${declarations.join('\n\n')}\n`, keys }
}
