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
  export type JsonConditionLiteral =
    | string
    | number
    | boolean
    | null
    | readonly JsonConditionLiteral[]
    | { readonly [key: string]: JsonConditionLiteral }

  export interface JsonSchemaChoice<TValue extends string = string> {
    readonly const: TValue
    readonly title?: string
    readonly description?: string
  }

  export interface JsonPropertyCommon {
    readonly title?: string
    readonly description?: string
  }

  export interface JsonBooleanPropertySchema extends JsonPropertyCommon {
    readonly type: 'boolean'
    readonly default?: boolean
  }

  export interface JsonStringPropertySchema<
    TValue extends string = string,
  > extends JsonPropertyCommon {
    readonly type: 'string'
    readonly default?: TValue
    readonly format?: 'password'
    readonly writeOnly?: boolean
    readonly pattern?: string
    readonly minLength?: number
    readonly maxLength?: number
    readonly enum?: readonly TValue[]
    readonly oneOf?: readonly JsonSchemaChoice<TValue>[]
  }

  export interface JsonNumberPropertySchema extends JsonPropertyCommon {
    readonly type: 'number'
    readonly default?: number
    readonly minimum?: number
    readonly maximum?: number
    readonly multipleOf?: number
  }

  export interface JsonIntegerPropertySchema extends JsonPropertyCommon {
    readonly type: 'integer'
    readonly default?: number
    readonly minimum?: number
    readonly maximum?: number
    readonly multipleOf?: number
  }

  export interface JsonArrayStringItemsSchema<TValue extends string = string> {
    readonly type?: 'string'
    readonly pattern?: string
    readonly minLength?: number
    readonly maxLength?: number
    readonly enum?: readonly TValue[]
    readonly oneOf?: readonly JsonSchemaChoice<TValue>[]
  }

  export interface JsonArrayPropertySchema<
    TValue extends string = string,
  > extends JsonPropertyCommon {
    readonly type: 'array'
    readonly items: JsonArrayStringItemsSchema<TValue>
    readonly default?: readonly TValue[]
    readonly minItems?: number
    readonly maxItems?: number
    readonly uniqueItems?: boolean
  }

  export type JsonPropertySchema =
    | JsonBooleanPropertySchema
    | JsonStringPropertySchema<string>
    | JsonNumberPropertySchema
    | JsonIntegerPropertySchema
    | JsonArrayPropertySchema<string>

  export type JsonSchemaDialect =
    | 'https://json-schema.org/draft/2020-12/schema'
    | 'http://json-schema.org/draft/2020-12/schema'
    | 'https://json-schema.org/draft-07/schema#'
    | 'http://json-schema.org/draft-07/schema#'
    | 'https://json-schema.org/draft-07/schema'
    | 'http://json-schema.org/draft-07/schema'

  export interface JsonObjectSchema<
    TProps extends Record<string, JsonPropertySchema> = Record<
      string,
      JsonPropertySchema
    >,
  > {
    readonly $schema?: JsonSchemaDialect
    readonly type: 'object'
    readonly title?: string
    readonly description?: string
    readonly properties?: TProps
    readonly required?: readonly (keyof TProps & string)[]
    readonly additionalProperties?: false
  }

  export type UiRuleEffect = 'SHOW' | 'HIDE' | 'ENABLE' | 'DISABLE'

  export type UiConditionSchema =
    | { readonly const: JsonConditionLiteral; readonly enum?: never }
    | { readonly enum: readonly JsonConditionLiteral[]; readonly const?: never }

  export interface UiRuleCondition {
    /** JSON Pointer to sibling property, e.g. \`#/properties/enableIpv6\`. */
    readonly scope: \`#/properties/\${string}\`
    readonly schema: UiConditionSchema
  }

  export interface UiRule {
    readonly effect: UiRuleEffect
    readonly condition: UiRuleCondition
  }

  export interface UiControlOptions {
    readonly placeholder?: string
    readonly multi?: boolean
    readonly format?: 'password'
  }

  export type UiSchemaElement =
    | {
        readonly type: 'VerticalLayout'
        readonly elements: readonly UiSchemaElement[]
        readonly rule?: UiRule
      }
    | {
        readonly type: 'HorizontalLayout'
        readonly elements: readonly UiSchemaElement[]
        readonly rule?: UiRule
      }
    | {
        readonly type: 'Group'
        readonly label: string
        readonly description?: string
        readonly elements: readonly UiSchemaElement[]
        readonly rule?: UiRule
      }
    | {
        readonly type: 'Control'
        readonly scope: \`#/properties/\${string}\`
        readonly label?: string
        readonly description?: string
        readonly options?: UiControlOptions
        readonly rule?: UiRule
      }

  type InferOneOfConst<TChoices> = TChoices extends readonly (infer TChoice)[]
    ? TChoice extends { readonly const: infer TValue extends string }
      ? TValue
      : string
    : string

  type InferEnumValue<TEnum> = TEnum extends readonly (infer TValue extends string)[]
    ? TValue
    : string

  type InferStringSchemaValue<TSchema> = TSchema extends {
    readonly oneOf: infer TChoices
  }
    ? TChoices extends readonly unknown[]
      ? InferOneOfConst<TChoices>
      : string
    : TSchema extends { readonly enum: infer TEnum }
      ? TEnum extends readonly unknown[]
        ? InferEnumValue<TEnum>
        : string
      : string

  type InferPropertyBaseValue<TField> = TField extends {
    readonly type: 'boolean'
  }
    ? boolean
    : TField extends { readonly type: 'number' | 'integer' }
      ? number
      : TField extends { readonly type: 'string' }
        ? InferStringSchemaValue<TField>
        : TField extends {
              readonly type: 'array'
              readonly items: infer TItems
            }
          ? readonly InferStringSchemaValue<TItems>[]
          : unknown

  type HasDefaultValue<TField> = 'default' extends keyof TField
    ? TField['default'] extends undefined
      ? false
      : true
    : false

  type ExtractRequiredKeys<TSchema> = TSchema extends {
    readonly required: readonly (infer TReq extends string)[]
  }
    ? TReq
    : never

  type IsGuaranteedProperty<
    K extends PropertyKey,
    TField,
    TReq extends string,
  > = K extends TReq ? true : HasDefaultValue<TField>

  type SimplifyOptions<T> = { readonly [K in keyof T]: T[K] }

  export type InferJsonObjectSchema<TSchema> = TSchema extends {
    readonly properties: infer TProps extends Record<string, unknown>
  }
    ? SimplifyOptions<
        {
          readonly [K in keyof TProps as IsGuaranteedProperty<
            K,
            TProps[K],
            ExtractRequiredKeys<TSchema>
          > extends true
            ? K
            : never]: InferPropertyBaseValue<TProps[K]>
        } & {
          readonly [K in keyof TProps as IsGuaranteedProperty<
            K,
            TProps[K],
            ExtractRequiredKeys<TSchema>
          > extends true
            ? never
            : K]?: InferPropertyBaseValue<TProps[K]>
        }
      >
    : Record<string, never>

  export type ScriptTransformContext<
    TOptions extends Record<string, unknown> = Record<string, unknown>,
  > = ScriptExecutionContext<TOptions>

  export interface ScriptTransformDefinition<
    TSchema extends JsonObjectSchema = JsonObjectSchema<Record<never, never>>,
  > {
    readonly meta?: ScriptTransformMeta
    readonly schema?: TSchema
    readonly uiSchema?: UiSchemaElement
    transform(
      ctx: ScriptTransformContext<InferJsonObjectSchema<TSchema>>,
      ...invalidExtraParameters: never[]
    ): ClashConfig | Promise<ClashConfig>
  }

  export interface ScriptTransformDescriptor<
    TSchema extends JsonObjectSchema = JsonObjectSchema<Record<never, never>>,
  > {
    readonly meta?: Readonly<ScriptTransformMeta>
    readonly schema?: Readonly<TSchema>
    readonly uiSchema?: Readonly<UiSchemaElement>
    readonly transform: (
      ctx: ScriptTransformContext<InferJsonObjectSchema<TSchema>>,
    ) => ClashConfig | Promise<ClashConfig>
  }

  /**
   * Declares a structured Clash Nyanpasu script transform with optional
   * metadata, a standard JSON Schema (Draft 2020-12), an optional JSON Forms
   * \`uiSchema\`, and a single-parameter \`transform(ctx)\` entrypoint.
   *
   * @example
   * export default defineTransform({
   *   meta: { name: 'Smart Routing', version: '1.0.0' },
   *   schema: {
   *     type: 'object',
   *     properties: {
   *       enableIpv6: { type: 'boolean', title: 'Enable IPv6', default: true },
   *     },
   *   },
   *   transform(ctx) {
   *     ctx.config.ipv6 = ctx.options.enableIpv6
   *     return ctx.config
   *   },
   * })
   */
  export function defineTransform<
    const TSchema extends JsonObjectSchema = JsonObjectSchema<
      Record<never, never>
    >,
  >(
    definition: ScriptTransformDefinition<TSchema>,
  ): ScriptTransformDescriptor<TSchema>

  /**
   * Concise single-parameter function shorthand for transforms that do not
   * declare metadata or a JSON Schema options form.
   *
   * @example
   * export default defineTransform((ctx) => {
   *   ctx.config.ipv6 = false
   *   return ctx.config
   * })
   */
  export function defineTransform(
    transform: (
      ctx: ScriptTransformContext<Record<string, never>>,
      ...invalidExtraParameters: never[]
    ) => ClashConfig | Promise<ClashConfig>,
  ): ScriptTransformDescriptor<JsonObjectSchema<Record<never, never>>>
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
