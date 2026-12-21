import { parseArgs } from 'node:util'
import type { z } from 'zod'
import { execInherit } from './command.ts'

export interface OptionSpec {
  type: 'string' | 'boolean'
  short?: string
  multiple?: boolean
  default?: string | boolean | string[]
  description: string
  placeholder?: string
}

export interface PositionalSpec {
  name: string
  required?: boolean
  variadic?: boolean
  description: string
}

export interface EnvVarDoc {
  name: string
  required?: boolean
  description: string
}

type OptionValue<T extends OptionSpec> = T['type'] extends 'boolean'
  ? T['multiple'] extends true
    ? boolean[]
    : T['default'] extends boolean
      ? boolean
      : boolean | undefined
  : T['multiple'] extends true
    ? string[]
    : T['default'] extends string
      ? string
      : string | undefined

export type ParsedOptions<TOptions extends Record<string, OptionSpec>> = {
  [K in keyof TOptions]: OptionValue<TOptions[K]>
}

export interface CommandIO {
  argv?: readonly string[]
  env?: Record<string, string | undefined>
  stdout?: (line: string) => void
  stderr?: (line: string) => void
}

export interface CommandRunContext<
  TOptions extends Record<string, OptionSpec>,
  TEnv,
> {
  options: ParsedOptions<TOptions>
  positionals: string[]
  env: TEnv
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export interface CommandDefinition<
  TOptions extends Record<string, OptionSpec> = Record<string, OptionSpec>,
  TEnv = Record<string, string | undefined>,
> {
  name: string
  summary: string
  description?: string
  options?: TOptions
  positionals?: readonly PositionalSpec[]
  env?: z.ZodType<TEnv>
  envDocs?: readonly EnvVarDoc[]
  run: (ctx: CommandRunContext<TOptions, TEnv>) => Promise<void> | void
}

export interface ScriptCommand {
  readonly name: string
  readonly summary: string
  formatHelp(): string
  execute(io?: CommandIO): Promise<void>
}

export class CliUsageError extends Error {
  readonly exitCode: number

  constructor(message: string, exitCode = 2) {
    super(message)
    this.name = 'CliUsageError'
    this.exitCode = exitCode
  }
}

function formatUsageLine(
  name: string,
  options: Record<string, OptionSpec>,
  positionals: readonly PositionalSpec[],
): string {
  const parts = [name]
  if (Object.keys(options).length > 0) {
    parts.push('[options]')
  }
  for (const pos of positionals) {
    const suffix = pos.variadic ? '...' : ''
    parts.push(
      pos.required ? `<${pos.name}${suffix}>` : `[${pos.name}${suffix}]`,
    )
  }
  return parts.join(' ')
}

function formatHelpText(
  name: string,
  summary: string,
  description: string | undefined,
  options: Record<string, OptionSpec>,
  positionals: readonly PositionalSpec[],
  envDocs: readonly EnvVarDoc[],
): string {
  const lines: string[] = [
    `${name} — ${summary}`,
    '',
    `Usage: ${formatUsageLine(name, options, positionals)}`,
  ]
  if (description) {
    lines.push('', description)
  }
  if (positionals.length > 0) {
    lines.push('', 'Arguments:')
    for (const pos of positionals) {
      const label = pos.required ? `${pos.name} (required)` : pos.name
      lines.push(`  ${label.padEnd(24)} ${pos.description}`)
    }
  }
  lines.push('', 'Options:')
  for (const [key, spec] of Object.entries(options)) {
    const shortPart = spec.short ? `-${spec.short}, ` : '    '
    const valueHint =
      spec.type === 'string' ? ` <${spec.placeholder ?? 'value'}>` : ''
    const flag = `${shortPart}--${key}${valueHint}`
    const defaultHint =
      spec.default !== undefined ? ` (default: ${String(spec.default)})` : ''
    lines.push(`  ${flag.padEnd(28)} ${spec.description}${defaultHint}`)
  }
  lines.push(`  ${'-h, --help'.padEnd(28)} Show this help message`)

  if (envDocs.length > 0) {
    lines.push('', 'Environment:')
    for (const entry of envDocs) {
      const tag = entry.required ? ' (required)' : ''
      lines.push(`  ${entry.name.padEnd(28)} ${entry.description}${tag}`)
    }
  }
  return lines.join('\n')
}

function formatZodIssues(
  prefix: string,
  issues: readonly z.core.$ZodIssue[],
): string {
  const details = issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : '(root)'
      return `  - ${path}: ${issue.message}`
    })
    .join('\n')
  return `${prefix}:\n${details}`
}

/**
 * Define a self-documenting CLI command with automatic `--help`, typed
 * `node:util` `parseArgs` parsing, and fail-fast Zod environment validation.
 */
export function defineCommand<
  TOptions extends Record<string, OptionSpec> = Record<string, never>,
  TEnv = Record<string, string | undefined>,
>(definition: CommandDefinition<TOptions, TEnv>): ScriptCommand {
  const optionSpecs = (definition.options ?? {}) as TOptions
  const positionalSpecs = definition.positionals ?? []
  const envDocs = definition.envDocs ?? []

  const formatHelp = () =>
    formatHelpText(
      definition.name,
      definition.summary,
      definition.description,
      optionSpecs,
      positionalSpecs,
      envDocs,
    )

  return {
    name: definition.name,
    summary: definition.summary,
    formatHelp,
    async execute(io: CommandIO = {}) {
      const argv = [...(io.argv ?? process.argv.slice(2))]
      const rawEnv = io.env ?? process.env
      const stdout = io.stdout ?? ((line: string) => console.log(line))
      const stderr = io.stderr ?? ((line: string) => console.error(line))

      const parseOptions: Record<
        string,
        {
          type: 'string' | 'boolean'
          short?: string
          multiple?: boolean
          default?: string | boolean | string[]
        }
      > = {
        help: { type: 'boolean', short: 'h', default: false },
      }
      for (const [key, spec] of Object.entries(optionSpecs)) {
        parseOptions[key] = {
          type: spec.type,
          ...(spec.short ? { short: spec.short } : {}),
          ...(spec.multiple ? { multiple: true } : {}),
          ...(spec.default !== undefined ? { default: spec.default } : {}),
        }
      }

      let parsed: ReturnType<typeof parseArgs>
      try {
        parsed = parseArgs({
          args: argv,
          options: parseOptions,
          allowPositionals: positionalSpecs.length > 0,
          strict: true,
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new CliUsageError(`${reason}\n\n${formatHelp()}`)
      }

      if (parsed.values['help'] === true) {
        stdout(formatHelp())
        return
      }

      const requiredCount = positionalSpecs.filter((p) => p.required).length
      const hasVariadic = positionalSpecs.some((p) => p.variadic)
      if (parsed.positionals.length < requiredCount) {
        const missing = positionalSpecs[parsed.positionals.length]
        throw new CliUsageError(
          `Missing required argument <${missing?.name ?? 'arg'}>.\n\n${formatHelp()}`,
        )
      }
      if (!hasVariadic && parsed.positionals.length > positionalSpecs.length) {
        throw new CliUsageError(
          `Unexpected extra argument: ${parsed.positionals[positionalSpecs.length]}.\n\n${formatHelp()}`,
        )
      }

      let validatedEnv: TEnv
      if (definition.env) {
        const check = definition.env.safeParse(rawEnv)
        if (!check.success) {
          throw new CliUsageError(
            formatZodIssues(
              `Invalid environment for "${definition.name}"`,
              check.error.issues,
            ),
          )
        }
        validatedEnv = check.data
      } else {
        validatedEnv = rawEnv as TEnv
      }

      const cleanOptions: Record<string, unknown> = {}
      for (const key of Object.keys(optionSpecs)) {
        cleanOptions[key] = parsed.values[key]
      }

      await definition.run({
        options: cleanOptions as ParsedOptions<TOptions>,
        positionals: parsed.positionals,
        env: validatedEnv,
        stdout,
        stderr,
      })
    },
  }
}

/** Run a `ScriptCommand` as a standalone script entrypoint. */
export async function runCliCommand(
  command: ScriptCommand,
  argv: readonly string[] = process.argv.slice(2),
): Promise<void> {
  try {
    await command.execute({ argv })
  } catch (error) {
    if (error instanceof CliUsageError) {
      console.error(error.message)
      process.exitCode = error.exitCode
      return
    }
    throw error
  }
}

export interface DelegatedScriptEntry {
  readonly kind: 'script'
  readonly name: string
  readonly summary: string
  readonly scriptPath: string
  readonly extraArgs?: readonly string[]
}

export interface NativeCommandEntry {
  readonly kind: 'command'
  readonly name: string
  readonly command: ScriptCommand
}

export type RouterCommandEntry = DelegatedScriptEntry | NativeCommandEntry

export interface RouterGroup {
  readonly name: string
  readonly summary: string
  readonly commands: readonly RouterCommandEntry[]
  /** Handles argv when the subcommand token is not a registered command name. */
  readonly defaultCommand?: ScriptCommand
  /** Optional usage note appended to the group help output. */
  readonly helpFooter?: string
}

export interface CliRouter {
  formatRootHelp(): string
  formatGroupHelp(groupName: string): string
  execute(io?: CommandIO): Promise<void>
}

export function createCliRouter(config: {
  name: string
  summary: string
  groups: readonly RouterGroup[]
}): CliRouter {
  const groupMap = new Map(config.groups.map((g) => [g.name, g]))

  const formatRootHelp = () => {
    const lines = [
      `${config.name} — ${config.summary}`,
      '',
      `Usage: ${config.name} <group> <command> [args...]`,
      '',
      'Groups:',
    ]
    for (const group of config.groups) {
      lines.push(`  ${group.name.padEnd(16)} ${group.summary}`)
    }
    lines.push(
      '',
      `Run "${config.name} <group> --help" to list commands in a group.`,
    )
    return lines.join('\n')
  }

  const formatGroupHelp = (groupName: string) => {
    const group = groupMap.get(groupName)
    if (!group) {
      throw new CliUsageError(
        `Unknown group "${groupName}".\n\n${formatRootHelp()}`,
      )
    }
    const lines = [
      `${config.name} ${group.name} — ${group.summary}`,
      '',
      `Usage: ${config.name} ${group.name} <command> [args...]`,
      '',
      'Commands:',
    ]
    for (const entry of group.commands) {
      const summary =
        entry.kind === 'command' ? entry.command.summary : entry.summary
      lines.push(`  ${entry.name.padEnd(26)} ${summary}`)
    }
    if (group.helpFooter) {
      lines.push('', group.helpFooter)
    }
    return lines.join('\n')
  }

  return {
    formatRootHelp,
    formatGroupHelp,
    async execute(io: CommandIO = {}) {
      const argv = [...(io.argv ?? process.argv.slice(2))]
      const stdout = io.stdout ?? ((line: string) => console.log(line))
      const [groupName, commandName, ...rest] = argv

      if (!groupName || groupName === '--help' || groupName === '-h') {
        stdout(formatRootHelp())
        return
      }

      const group = groupMap.get(groupName)
      if (!group) {
        throw new CliUsageError(
          `Unknown group "${groupName}".\n\n${formatRootHelp()}`,
        )
      }

      if (!commandName || commandName === '--help' || commandName === '-h') {
        stdout(formatGroupHelp(groupName))
        return
      }

      const entry = group.commands.find((c) => c.name === commandName)
      if (!entry) {
        if (group.defaultCommand) {
          await group.defaultCommand.execute({
            ...io,
            argv: [commandName, ...rest],
          })
          return
        }
        throw new CliUsageError(
          `Unknown command "${groupName} ${commandName}".\n\n${formatGroupHelp(groupName)}`,
        )
      }

      if (entry.kind === 'command') {
        await entry.command.execute({
          ...io,
          argv: rest,
        })
        return
      }

      await execInherit(process.execPath, {
        args: [entry.scriptPath, ...(entry.extraArgs ?? []), ...rest],
      })
    },
  }
}
