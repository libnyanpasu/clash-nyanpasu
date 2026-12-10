/**
 * Declares the `nyan:` modules (`backend/boa_utils/src/module/builtin.rs`).
 *
 * `nyan:yaml`, `nyan:es-toolkit`, `nyan:dedent` and `nyan:js-base64` forward to
 * the declarations of the npm package version the engine embeds
 * (`BUILTIN_MODULE_DECLARATIONS`). `nyan:sdk` (`builtin/sdk.js`) and
 * `nyan:utils` (`builtin/utils.js`) are local to the engine, so they are
 * written here. The embedded yaml and dedent bundles also export a default,
 * which their typings lack.
 */
export const NYAN_MODULES_DTS = `
declare module 'nyan:sdk' {
  export type ScriptConditionLiteral =
    | string
    | number
    | boolean
    | null
    | readonly ScriptConditionLiteral[]
    | { readonly [key: string]: ScriptConditionLiteral }

  export type ScriptOptionCondition =
    | {
        /** Sibling option key in the same manifest to test against. */
        readonly field: string
        /** Show this field only when the target option equals this literal value. */
        readonly equals: ScriptConditionLiteral
      }
    | {
        /** Sibling option key in the same manifest to test against. */
        readonly field: string
        /** Show this field when the target option matches any value in the list. */
        readonly one_of: readonly ScriptConditionLiteral[]
      }
    | {
        /** Sibling option key in the same manifest to test against. */
        readonly field: string
        /** Show this field when the target option matches any value in the list. */
        readonly oneOf: readonly ScriptConditionLiteral[]
      }

  export interface ScriptOptionChoice<TValue extends string = string> {
    readonly label: string
    readonly value: TValue
    readonly description?: string
  }

  export interface ScriptOptionCommon {
    readonly label: string
    readonly description?: string
    readonly group?: string
    readonly required?: boolean
    readonly visible_when?: ScriptOptionCondition
    readonly visibleWhen?: ScriptOptionCondition
  }

  export interface BooleanOptionField extends ScriptOptionCommon {
    readonly type: 'boolean'
    readonly default?: boolean
  }

  export interface StringOptionField extends ScriptOptionCommon {
    readonly type: 'string'
    readonly default?: string
    readonly placeholder?: string
    readonly multiline?: boolean
    readonly secret?: boolean
    readonly pattern?: string
    readonly min_length?: number
    readonly minLength?: number
    readonly max_length?: number
    readonly maxLength?: number
  }

  export interface NumberOptionField extends ScriptOptionCommon {
    readonly type: 'number'
    readonly default?: number
    readonly min?: number
    readonly max?: number
    readonly step?: number
    readonly integer?: boolean
  }

  export interface SelectOptionField<
    TValue extends string = string,
  > extends ScriptOptionCommon {
    readonly type: 'select'
    readonly options: readonly ScriptOptionChoice<TValue>[]
    readonly default?: TValue
  }

  export interface MultiSelectOptionField<
    TValue extends string = string,
  > extends ScriptOptionCommon {
    readonly type: 'multiselect'
    readonly options: readonly ScriptOptionChoice<TValue>[]
    readonly default?: readonly TValue[]
  }

  export interface StringListOptionField extends ScriptOptionCommon {
    readonly type: 'string_list'
    readonly default?: readonly string[]
    readonly placeholder?: string
    readonly max_items?: number
    readonly maxItems?: number
  }

  export type ScriptOptionField =
    | BooleanOptionField
    | StringOptionField
    | NumberOptionField
    | SelectOptionField<string>
    | MultiSelectOptionField<string>
    | StringListOptionField

  export type ScriptOptionsSchema = Record<string, ScriptOptionField>

  type InferChoiceValue<TChoices> = TChoices extends readonly (infer TChoice)[]
    ? TChoice extends { readonly value: infer TValue extends string }
      ? TValue
      : string
    : string

  type InferOptionBaseValue<TField> = TField extends {
    readonly type: 'boolean'
  }
    ? boolean
    : TField extends { readonly type: 'number' }
      ? number
      : TField extends { readonly type: 'string' }
        ? string
        : TField extends {
              readonly type: 'select'
              readonly options: infer TChoices
            }
          ? InferChoiceValue<TChoices>
          : TField extends {
                readonly type: 'multiselect'
                readonly options: infer TChoices
              }
            ? readonly InferChoiceValue<TChoices>[]
            : TField extends { readonly type: 'string_list' }
              ? readonly string[]
              : unknown

  type HasDefaultValue<TField> = 'default' extends keyof TField
    ? TField['default'] extends undefined
      ? false
      : true
    : false

  type HasGuaranteedOptionValue<TField> = 'required' extends keyof TField
    ? TField['required'] extends true
      ? true
      : HasDefaultValue<TField>
    : HasDefaultValue<TField>

  type SimplifyOptions<T> = { readonly [K in keyof T]: T[K] }

  export type InferScriptOptions<TOptions extends ScriptOptionsSchema> =
    SimplifyOptions<
      {
        readonly [K in keyof TOptions as HasGuaranteedOptionValue<
          TOptions[K]
        > extends true
          ? K
          : never]: InferOptionBaseValue<TOptions[K]>
      } & {
        readonly [K in keyof TOptions as HasGuaranteedOptionValue<
          TOptions[K]
        > extends true
          ? never
          : K]?: InferOptionBaseValue<TOptions[K]>
      }
    >

  export interface ScriptTransformDefinition<
    TOptions extends ScriptOptionsSchema = Record<never, never>,
  > {
    readonly meta?: ScriptTransformMeta
    readonly options?: TOptions
    transform(
      config: ClashConfig,
      ctx: ScriptExecutionContext<InferScriptOptions<TOptions>>,
    ): ClashConfig | Promise<ClashConfig>
  }

  export interface ScriptTransformDescriptor<
    TOptions extends ScriptOptionsSchema = Record<never, never>,
  > {
    readonly meta?: Readonly<ScriptTransformMeta>
    readonly options?: Readonly<TOptions>
    readonly transform: (
      config: ClashConfig,
      ctx: ScriptExecutionContext<InferScriptOptions<TOptions>>,
    ) => ClashConfig | Promise<ClashConfig>
  }

  /**
   * Declares a structured Clash Nyanpasu script transform with optional
   * metadata and declarative user-configurable options.
   *
   * @example
   * export default defineTransform({
   *   meta: { name: 'Smart Routing', version: '1.0.0' },
   *   options: {
   *     enableIpv6: { type: 'boolean', label: 'Enable IPv6', default: true },
   *   },
   *   transform(config, ctx) {
   *     config.ipv6 = ctx.options.enableIpv6
   *     return config
   *   },
   * })
   */
  export function defineTransform<
    const TOptions extends ScriptOptionsSchema = Record<never, never>,
  >(
    definition: ScriptTransformDefinition<TOptions>,
  ): ScriptTransformDescriptor<TOptions>
}

declare module 'nyan:utils' {
  /**
   * Parses a YAML template literal. Interpolations are inserted as text and
   * common indentation is removed.
   *
   * @example
   * const proxy = yaml\`
   *   name: demo
   *   type: ss
   * \`
   */
  export function yaml(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): any
}

declare module 'nyan:yaml' {
  import * as YAML from 'yaml'
  export * from 'yaml'
  export default YAML
}

declare module 'nyan:es-toolkit' {
  export * from 'es-toolkit'
}

declare module 'nyan:dedent' {
  import dedent from 'dedent'
  export * from 'dedent'
  export default dedent
}

declare module 'nyan:js-base64' {
  export * from 'js-base64'
}
`
