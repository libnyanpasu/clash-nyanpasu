import type { JSONSchema, SchemasSettings } from 'monaco-yaml'
import {
  buildOverlaySchema,
  CLASH_SCHEMA_URI,
  OVERLAY_SCHEMA_URI,
} from './overlay-schema'
import { registerOverlayIntellisense } from './register'
import type { JsonSchema } from './schema-index'
import { withLegacyWorkerSupport } from './worker-compat'

export { registerOverlayIntellisense, withLegacyWorkerSupport }

/**
 * The model paths are bare file names (`<id>.clash.yaml`) that Monaco turns
 * into `file:///<id>.clash.yaml`, so each pattern also matches with a
 * directory in front.
 */
export const CLASH_FILE_MATCH = ['*.clash.yaml', '**/*.clash.yaml']
export const OVERLAY_FILE_MATCH = ['*.merge.yaml', '**/*.merge.yaml']

/**
 * The schemas `monaco-yaml` validates and completes against. Each has its own
 * URI: two schemas under one URI replace each other.
 */
export function createYamlSchemas(clash: JsonSchema): SchemasSettings[] {
  return [
    {
      uri: CLASH_SCHEMA_URI,
      fileMatch: CLASH_FILE_MATCH,
      schema: clash as JSONSchema,
    },
    {
      uri: OVERLAY_SCHEMA_URI,
      fileMatch: OVERLAY_FILE_MATCH,
      schema: buildOverlaySchema(clash) as JSONSchema,
    },
  ]
}
