import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { $ } from '../shared/shell.ts'
import { initializeSubmodules } from './prepare.ts'

async function main(args: string[]): Promise<void> {
  const source = args[0]
  if (!source || args.length !== 1) {
    console.error('Usage: pnpm run prepare:worktree <existing-checkout>')
    process.exit(1)
  }
  const sourceRoot = resolve(source)
  if (realpathSync(sourceRoot) === realpathSync(WORKSPACE_ROOT)) {
    throw new Error('The source and destination checkouts must be different')
  }
  await initializeSubmodules(WORKSPACE_ROOT, sourceRoot)
  await $`pnpm install --frozen-lockfile --prefer-offline`.cwd(WORKSPACE_ROOT)
}

if (import.meta.main) {
  await main(process.argv.slice(2))
}
