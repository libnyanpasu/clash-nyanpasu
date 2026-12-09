/**
 * The keys a script can reach below `config`, read from the same
 * meta-json-schema the YAML editor completes against, so a new Clash option
 * appears here with the schema and no list needs maintaining.
 */

import clashMetaSchema from 'meta-json-schema/schemas/meta-json-schema.json'
import {
  describeSchema,
  itemsOf,
  propertiesOf,
  type JsonSchema,
} from '../../yaml-intellisense/schema-index'

// The inferred JSON type marks keys optional that only some branches have.
const ROOT = clashMetaSchema as unknown as JsonSchema

/** A key below some value of the config, with its Markdown documentation. */
export interface ConfigKey {
  readonly key: string
  readonly description: string
  /** The schema as written, which holds the keys below this one. */
  readonly schema: JsonSchema
}

/** The keys of the object a schema describes. Unions list every branch's keys. */
const keysOfSchema = (schema: JsonSchema): ConfigKey[] =>
  [...propertiesOf(ROOT, schema, true)].map(([key, property]) => ({
    key,
    description: describeSchema(ROOT, property),
    schema: property,
  }))

/** The top-level keys of the config. */
export const getConfigKeys = (): ConfigKey[] => keysOfSchema(ROOT)

/** What a path of steps below `config` reaches. */
export interface ConfigPathTarget {
  /** The key each step named; undefined for an array element step. */
  readonly nodes: readonly (ConfigKey | undefined)[]
  /** The keys of the value the path ends at; empty when it is unknown or has none. */
  readonly keys: readonly ConfigKey[]
}

/**
 * Follows a path from `config`: a name steps into a key, `undefined` steps
 * into the elements of an array. Stops at the first step the schema does not
 * know, leaving the later nodes undefined and `keys` empty.
 */
export function resolveConfigPath(
  steps: readonly (string | undefined)[],
): ConfigPathTarget {
  let schema: JsonSchema | undefined = ROOT
  const nodes: (ConfigKey | undefined)[] = []

  for (const step of steps) {
    if (!schema) {
      nodes.push(undefined)
      continue
    }
    if (step === undefined) {
      schema = itemsOf(ROOT, schema, true)
      nodes.push(undefined)
      continue
    }
    const node: ConfigKey | undefined = keysOfSchema(schema).find(
      (candidate) => candidate.key === step,
    )
    nodes.push(node)
    schema = node?.schema
  }

  return { nodes, keys: schema ? keysOfSchema(schema) : [] }
}
