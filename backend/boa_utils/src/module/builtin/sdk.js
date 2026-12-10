const DEFINE_TRANSFORM_BRAND = Symbol.for('nyanpasu.defineTransform.v1')

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === null || proto === Object.prototype
}

/**
 * Declare a structured Clash Nyanpasu script transform with optional metadata
 * and declarative user-configurable options.
 *
 * @template {Record<string, unknown>} [TOptions=Record<string, never>]
 * @param {{
 *   meta?: { name?: string; version?: string; description?: string; author?: string };
 *   options?: TOptions;
 *   transform: (config: Record<string, unknown>, ctx: Record<string, unknown>) => unknown;
 * }} definition
 */
export function defineTransform(definition) {
  if (!isPlainObject(definition)) {
    throw new TypeError(
      'defineTransform expects a plain object definition ({ meta?, options?, transform })',
    )
  }
  if (typeof definition.transform !== 'function') {
    throw new TypeError(
      'defineTransform requires a transform(config, ctx) function',
    )
  }

  const descriptor = {}
  if (definition.meta !== undefined) {
    descriptor.meta = definition.meta
  }
  if (definition.options !== undefined) {
    descriptor.options = definition.options
  }
  descriptor.transform = definition.transform

  Object.defineProperty(descriptor, DEFINE_TRANSFORM_BRAND, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false,
  })

  return Object.freeze(descriptor)
}
