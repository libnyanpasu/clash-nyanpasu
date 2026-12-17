import { build$, type $Type, type CommandHandler } from 'dax'

export type { $Type as Shell, CommandHandler }

export interface ShellOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  /** Print each command before executing it. Defaults to `false`. */
  printCommand?: boolean
  /**
   * Custom commands registered on the shell instance, useful for unit-test
   * dependency injection without spawning real external binaries.
   */
  commands?: Record<string, CommandHandler>
}

/**
 * Create a CI-safe `dax` shell instance for glue and CLI orchestration scripts.
 *
 * Guardrails applied by default:
 * - `.stdin('null')` so non-interactive CI runs never hang waiting on a TTY.
 * - `.errorTail()` so quiet/piped commands automatically include trailing
 *   stdout/stderr lines in failure messages.
 *
 * Usage boundary:
 * - Prefer `shared/shell.ts` for linear CLI glue (`git`, `hdiutil`, `pnpm`).
 * - Keep `shared/command.ts` (`shell: false`) for credential/stdin-sensitive
 *   commands (`sftp`, `curl --config -`, nested container `sh -ec`) and pure
 *   `CommandRunner` DI modules.
 * - Do NOT use `$.path` or `$.request`; standardize on `node:fs/promises` and
 *   global `fetch`.
 */
export function createShell(options: ShellOptions = {}): $Type {
  return build$({
    commandBuilder: (builder) => {
      let next = builder.stdin('null').errorTail()
      if (options.cwd !== undefined) {
        next = next.cwd(options.cwd)
      }
      if (options.env !== undefined) {
        next = next.env(options.env)
      }
      if (options.printCommand) {
        next = next.printCommand(true)
      }
      if (options.commands !== undefined) {
        next = next.registerCommands(options.commands)
      }
      return next
    },
  })
}

/** Default preconfigured `dax` shell with `stdin('null')` and `.errorTail()`. */
export const $ = createShell()
