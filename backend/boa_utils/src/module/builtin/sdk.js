const DEFINE_TRANSFORM_BRAND = Symbol.for('nyanpasu.defineTransform.v1')
const ALLOWED_DEFINITION_KEYS = new Set([
  'meta',
  'schema',
  'uiSchema',
  'uischema',
  'transform',
])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

/**
 * Declare a structured Clash Nyanpasu script transform with optional metadata,
 * a standard JSON Schema (Draft 2020-12 subset), an optional JSON Forms
 * `uiSchema`, and a single-parameter `transform(ctx)` entrypoint — or pass a
 * single-parameter `(ctx) => config` function directly as a concise shorthand.
 *
 * @template {Record<string, unknown>} [TSchema=Record<string, never>]
 * @param {(
 *   | {
 *       meta?: { name?: string; version?: string; description?: string; author?: string };
 *       schema?: TSchema;
 *       uiSchema?: Record<string, unknown>;
 *       uischema?: Record<string, unknown>;
 *       transform: (ctx: Record<string, unknown>) => unknown;
 *     }
 *   | ((ctx: Record<string, unknown>) => unknown)
 * )} definition
 */
export function defineTransform(definition) {
  const normalized =
    typeof definition === 'function' ? { transform: definition } : definition

  if (!isPlainObject(normalized)) {
    throw new TypeError(
      'defineTransform expects a plain object definition ({ meta?, schema?, uiSchema?, transform(ctx) }) or a single-parameter (ctx) => config function',
    )
  }

  for (const key of Object.keys(normalized)) {
    if (!ALLOWED_DEFINITION_KEYS.has(key)) {
      throw new TypeError(
        `defineTransform received unknown property '${key}'; expected { meta?, schema?, uiSchema?, transform(ctx) }`,
      )
    }
  }

  if (normalized.uiSchema !== undefined && normalized.uischema !== undefined) {
    throw new TypeError(
      'defineTransform cannot specify both uiSchema and uischema',
    )
  }

  if (typeof normalized.transform !== 'function') {
    throw new TypeError('defineTransform requires a transform(ctx) function')
  }

  if (normalized.transform.length > 1) {
    throw new TypeError(
      'defineTransform transform(ctx) accepts a single ctx parameter ({ config, options, storage, meta }); 2-parameter (config, ctx) is only for legacy main(config, ctx)',
    )
  }

  const descriptor = {}
  if (normalized.meta !== undefined) {
    descriptor.meta = normalized.meta
  }
  if (normalized.schema !== undefined) {
    descriptor.schema = normalized.schema
  }
  const resolvedUiSchema =
    normalized.uiSchema !== undefined
      ? normalized.uiSchema
      : normalized.uischema
  if (resolvedUiSchema !== undefined) {
    descriptor.uiSchema = resolvedUiSchema
  }
  descriptor.transform = normalized.transform

  Object.defineProperty(descriptor, DEFINE_TRANSFORM_BRAND, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false,
  })

  return Object.freeze(descriptor)
}
