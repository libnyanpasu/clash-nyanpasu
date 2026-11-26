// The shared utilities typecheck without DOM types, so name the part used.
type CryptoLike = {
  randomUUID?: () => string
  getRandomValues?: (bytes: Uint8Array) => Uint8Array
}

function formatUuidV4(bytes: Uint8Array): string {
  // RFC 4122 section 4.4: set the version (4) and the variant (10xx) bits.
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))

  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-')
}

/**
 * An RFC 4122 version 4 UUID that also works in an insecure context, where
 * `crypto.randomUUID` is undefined (plain HTTP LuCI). It prefers `randomUUID`,
 * then `getRandomValues`, and falls back to `Math.random` only when no `crypto`
 * exists; the fallback is for opaque identifiers, never for secrets.
 */
export function randomUuid(): string {
  const cryptoApi = (globalThis as { crypto?: CryptoLike }).crypto

  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }

  const bytes = new Uint8Array(16)

  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }

  return formatUuidV4(bytes)
}
