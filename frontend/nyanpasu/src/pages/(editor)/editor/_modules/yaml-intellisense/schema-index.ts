/** The JSON Schema keywords the Clash schema uses and the overlay tools read. */
export interface JsonSchema {
  $ref?: string
  type?: string | string[]
  title?: string
  description?: string
  markdownDescription?: string
  items?: JsonSchema | JsonSchema[]
  properties?: Record<string, JsonSchema>
  allOf?: JsonSchema[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  definitions?: Record<string, JsonSchema>
  [keyword: string]: unknown
}

/** A property reachable from the Clash configuration root by a dotted path. */
export interface SchemaPath {
  /** The dotted path, as the runtime resolves it: `dns.nameserver`. */
  path: string
  /** The property schema as written, which usually holds a `$ref`. */
  schema: JsonSchema
  /** Whether the value is a sequence: `prepend__`, `append__` and `filter__` need one. */
  sequence: boolean
  /** The schema of a sequence's elements, when the schema has one. */
  items?: JsonSchema
}

export interface SchemaIndex {
  paths: readonly SchemaPath[]
  byPath: ReadonlyMap<string, SchemaPath>
}

/**
 * Paths whose schema declares no type but which hold sequences. The schema
 * describes `dns.fake-ip-filter` by title only.
 */
const UNTYPED_SEQUENCES: ReadonlySet<string> = new Set(['dns.fake-ip-filter'])

const MAX_DEPTH = 5

/** Resolves a root-relative `$ref` such as `#/definitions/dns`. */
export function resolveRef(root: JsonSchema, ref: string): JsonSchema {
  let node: unknown = root
  for (const segment of ref.replace(/^#\//, '').split('/')) {
    node = (node as Record<string, unknown> | undefined)?.[
      segment.replaceAll('~1', '/').replaceAll('~0', '~')
    ]
  }
  if (node == null) {
    throw new Error(`Unresolved $ref: ${ref}`)
  }
  return node as JsonSchema
}

/**
 * The schema, then everything it reaches through `$ref` and `allOf`, and with
 * `variants` through `anyOf` and `oneOf` too: a union of shapes then counts as
 * all of them, which suits completion but not the overlay's type checks.
 */
function* reachable(
  root: JsonSchema,
  schema: JsonSchema,
  variants = false,
  seen = new Set<JsonSchema>(),
): Generator<JsonSchema> {
  if (seen.has(schema)) {
    return
  }
  seen.add(schema)
  yield schema
  if (schema.$ref) {
    yield* reachable(root, resolveRef(root, schema.$ref), variants, seen)
  }
  for (const member of [
    ...(schema.allOf ?? []),
    ...(variants ? [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])] : []),
  ]) {
    yield* reachable(root, member, variants, seen)
  }
}

const typesOf = (root: JsonSchema, schema: JsonSchema) =>
  [...reachable(root, schema)].flatMap((node) => [node.type ?? []].flat())

/** The properties of a schema through `$ref` and `allOf`, in schema order. */
export function propertiesOf(
  root: JsonSchema,
  schema: JsonSchema,
  variants = false,
) {
  const properties = new Map<string, JsonSchema>()
  for (const node of reachable(root, schema, variants)) {
    for (const [name, property] of Object.entries(node.properties ?? {})) {
      if (!properties.has(name)) {
        properties.set(name, property)
      }
    }
  }
  return properties
}

/** The element schema of a sequence schema, when it declares one. */
export function itemsOf(
  root: JsonSchema,
  schema: JsonSchema,
  variants = false,
) {
  for (const node of reachable(root, schema, variants)) {
    if (node.items && !Array.isArray(node.items)) {
      return node.items
    }
  }
  return undefined
}

/**
 * Every property path of the Clash configuration, depth first. Arrays are not
 * entered, so a path never carries an index.
 */
export function createSchemaIndex(root: JsonSchema): SchemaIndex {
  const paths: SchemaPath[] = []

  const visit = (schema: JsonSchema, prefix: string, depth: number) => {
    for (const [name, property] of propertiesOf(root, schema)) {
      const path = prefix === '' ? name : `${prefix}.${name}`
      const types = typesOf(root, property)
      paths.push({
        path,
        schema: property,
        sequence:
          types.includes('array') ||
          (types.length === 0 && UNTYPED_SEQUENCES.has(path)),
        items: itemsOf(root, property),
      })
      if (depth < MAX_DEPTH && types.includes('object')) {
        visit(property, path, depth + 1)
      }
    }
  }
  visit(root, '', 1)

  return { paths, byPath: new Map(paths.map((entry) => [entry.path, entry])) }
}

/** Title and description of a property as Markdown, from the schema as written. */
export function describeSchema(root: JsonSchema, schema: JsonSchema) {
  const pick = (read: (node: JsonSchema) => string | undefined) => {
    for (const node of reachable(root, schema)) {
      const text = read(node)
      if (text) {
        return text
      }
    }
    return undefined
  }
  const title = pick((node) => node.title)
  const description = pick(
    (node) => node.markdownDescription ?? node.description,
  )
  return [title, description]
    .filter(
      (part, index, parts): part is string =>
        !!part && parts.indexOf(part) === index,
    )
    .join('\n\n')
}
