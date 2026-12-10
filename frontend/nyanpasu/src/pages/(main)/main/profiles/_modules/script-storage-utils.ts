import type {
  ProfileId,
  ProfileItem_Serialize,
  ScriptStorageScope,
  Value,
} from '@nyanpasu/rpc/types'
import { isProxyProfile, type ConfigProfile } from './utils'

export const SCRIPT_STORAGE_KEY_MAX_BYTES = 128
export const SCRIPT_STORAGE_VALUE_MAX_BYTES = 64 * 1024
export const SCRIPT_STORAGE_MAX_KEYS = 256
export const SCRIPT_STORAGE_MAX_SCRIPT_BYTES = 1024 * 1024
export const SCRIPT_STORAGE_MAX_GLOBAL_BYTES = 16 * 1024 * 1024

const KEY_ALLOWED_PATTERN = /^[A-Za-z0-9._:-]+$/
const utf8Encoder = new TextEncoder()

export type ScriptStorageScopeMode = 'script' | 'profile'

export type KeyValidationResult =
  { ok: true; key: string } | { ok: false; reason: 'empty' | 'invalid' }

export type JsonValueParseResult =
  | { ok: true; value: Value }
  | { ok: false; reason: 'empty' | 'invalid_json' | 'value_too_large' }

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength
}

/**
 * Mirrors `nyanpasu_config::script_storage::validate_storage_key` so form
 * edits fail fast with localized feedback before round-tripping over RPC.
 */
export function validateScriptStorageKey(raw: string): KeyValidationResult {
  if (raw.length === 0) {
    return { ok: false, reason: 'empty' }
  }

  if (
    raw === '.' ||
    raw === '..' ||
    utf8ByteLength(raw) > SCRIPT_STORAGE_KEY_MAX_BYTES ||
    !KEY_ALLOWED_PATTERN.test(raw)
  ) {
    return { ok: false, reason: 'invalid' }
  }

  return { ok: true, key: raw }
}

/**
 * Parses a JSON literal and enforces the 64 KiB serialized single-entry cap.
 */
export function parseScriptStorageJson(raw: string): JsonValueParseResult {
  if (raw.trim().length === 0) {
    return { ok: false, reason: 'empty' }
  }

  let parsed: Value
  try {
    parsed = JSON.parse(raw) as Value
  } catch {
    return { ok: false, reason: 'invalid_json' }
  }

  const canonical = JSON.stringify(parsed)
  if (
    typeof canonical !== 'string' ||
    utf8ByteLength(canonical) > SCRIPT_STORAGE_VALUE_MAX_BYTES
  ) {
    return { ok: false, reason: 'value_too_large' }
  }

  return { ok: true, value: parsed }
}

export function resolveScriptStorageScope(
  mode: ScriptStorageScopeMode,
  targetProfileId: ProfileId | null,
): ScriptStorageScope | null {
  if (mode === 'script') {
    return { kind: 'script' }
  }
  if (!targetProfileId) {
    return null
  }
  return {
    kind: 'profile',
    target_profile_id: targetProfileId,
  }
}

/**
 * Orders config profiles so profiles referencing `transformId` appear first
 * when picking a target for `profile` scope inspection.
 */
export function selectTargetConfigProfiles(
  profiles: readonly ProfileItem_Serialize[],
  transformId: ProfileId,
): ConfigProfile[] {
  const configs = profiles.filter(isProxyProfile)
  const attached: ConfigProfile[] = []
  const others: ConfigProfile[] = []

  for (const item of configs) {
    if (item.config.transforms?.includes(transformId)) {
      attached.push(item)
    } else {
      others.push(item)
    }
  }

  return [...attached, ...others]
}

export function formatJsonPreview(value: Value, pretty = true): string {
  return JSON.stringify(value, null, pretty ? 2 : undefined)
}

export function quotaPercent(used: number, max: number): number {
  if (max <= 0) return 0
  return Math.min(100, Math.max(0, (used / max) * 100))
}
