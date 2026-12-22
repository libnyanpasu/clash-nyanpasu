import { join } from 'node:path'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import {
  runCommand,
  type CommandOptions,
  type CommandOutput,
} from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

const DEFAULT_DAYS = '14'

export type CommandRunner = (
  command: string,
  options?: CommandOptions,
) => Promise<Pick<CommandOutput, 'success' | 'code'>>

/** Remove stale Cargo build artifacts from backend/target using cargo-sweep. */
export async function cleanTargetStale(
  args: string[],
  runner: CommandRunner = runCommand,
  workspaceRoot: string = WORKSPACE_ROOT,
): Promise<void> {
  const days = args[0] ?? DEFAULT_DAYS
  if (!/^\d+$/.test(days) || args.length > 1) {
    throw new Error('Usage: pnpm run ops dev clean-target [days]')
  }

  const probe = await runner('cargo', {
    cwd: workspaceRoot,
    args: ['sweep', '--version'],
  })
  if (!probe.success) {
    throw new Error(
      'cargo-sweep is not installed. Install it with `cargo binstall cargo-sweep` or `cargo install cargo-sweep`.',
    )
  }

  const backendDir = join(workspaceRoot, 'backend')
  for (const sweepArgs of [
    ['sweep', '--installed'],
    ['sweep', '--time', days],
  ]) {
    const result = await runner('cargo', {
      cwd: backendDir,
      args: sweepArgs,
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (!result.success) {
      throw new Error(`cargo ${sweepArgs.join(' ')} failed (${result.code})`)
    }
  }
}

export const cleanTargetCommand = defineCommand({
  name: 'pnpm run ops dev clean-target',
  summary: 'Remove stale Cargo build artifacts via cargo-sweep',
  positionals: [
    {
      name: 'days',
      description: `Retention window in days (default: ${DEFAULT_DAYS})`,
    },
  ],
  async run({ positionals }) {
    await cleanTargetStale(positionals)
  },
})

export async function main(args: string[]): Promise<void> {
  await cleanTargetStale(args)
}

if (import.meta.main) {
  await runCliCommand(cleanTargetCommand)
}
