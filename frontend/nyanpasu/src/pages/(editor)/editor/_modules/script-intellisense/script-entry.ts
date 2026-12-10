/**
 * The type the script template annotates its entry function with
 * (`/** @type {config} *\/ export default function (profile)`). Without it
 * the name is unresolved and `profile` is `any`, so the template gets no
 * completion for the Clash config it receives.
 */
export const SCRIPT_ENTRY_DTS = `
type ScriptStorageScopeKind = 'script' | 'profile'

interface ScriptStorageOptions {
  /** Logical scope: 'script' (default) or 'profile' (bound to target profile). */
  scope?: ScriptStorageScopeKind
}

interface ScriptStorageKeysOptions extends ScriptStorageOptions {
  /** Optional prefix filter applied to logical keys. */
  prefix?: string
}

interface ScriptStorage {
  /** Read a JSON value from scoped script storage, or \`undefined\` when absent. */
  get<T = unknown>(key: string, options?: ScriptStorageOptions): T | undefined
  /** Check whether \`key\` exists in the selected storage scope. */
  has(key: string, options?: ScriptStorageOptions): boolean
  /** List sorted keys in the selected storage scope. */
  keys(options?: ScriptStorageKeysOptions): string[]
  /** Persist a JSON-serializable value (throws in read-only transform mode). */
  set(key: string, value: unknown, options?: ScriptStorageOptions): void
  /** Delete \`key\` from the selected storage scope (throws in read-only transform mode). */
  delete(key: string, options?: ScriptStorageOptions): boolean
  /** Clear all keys in the selected storage scope (throws in read-only transform mode). */
  clear(options?: ScriptStorageOptions): number
}

interface ScriptTransformMeta {
  /** Human-readable display name for this script transform. */
  readonly name?: string
  /** Semantic version or revision label. */
  readonly version?: string
  /** Short plain-text summary shown in the Options dialog. */
  readonly description?: string
  /** Author or maintainer name. */
  readonly author?: string
}

interface ScriptExecutionContext<
  TOptions extends Record<string, unknown> = Record<string, unknown>,
> {
  /** Mutable Clash configuration object for this pipeline step. */
  readonly config: ClashConfig
  /** Scoped JSON key-value storage bound to this script or target profile. */
  readonly storage: ScriptStorage
  /** Frozen resolved option values declared via \`defineTransform({ schema })\`. */
  readonly options: Readonly<TOptions>
  /** Frozen transform metadata declared via \`defineTransform({ meta })\`, when present. */
  readonly meta?: Readonly<ScriptTransformMeta>
}

/**
 * Unified global execution context aligned with Lua's global \`ctx\` table.
 * Available directly in any JavaScript transform (\`ctx.config\`, \`ctx.storage\`, \`ctx.options\`).
 */
declare const ctx: Readonly<ScriptExecutionContext>

/** A legacy profile script: receives the Clash config and optional execution context, returning the config to use. */
type config = (
  profile: ClashConfig,
  ctx?: ScriptExecutionContext,
) => ClashConfig | Promise<ClashConfig>
`
