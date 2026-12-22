/**
 * End-to-end harness for the OpenWrt port: installs the built packages into podman OpenWrt
 * containers and drives the real services (procd, ubus/rpcd, uhttpd/LuCI, nft/ip, mihomo).
 *
 *   pnpm run ops openwrt e2e-podman --packages-dir <dir> --core <mihomo> [--release all] [--keep]
 */

import { access } from 'node:fs/promises'
import { consola } from '../shared/logger.ts'
import { E2E_USAGE, parseE2eArgs } from './e2e/options.ts'
import { hostPodman } from './e2e/podman.ts'
import {
  countByStatus,
  formatDetails,
  formatResultTable,
  hasFailures,
  type ReleaseResults,
} from './e2e/report.ts'
import { runRelease } from './e2e/runner.ts'

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(E2E_USAGE)
    return 0
  }
  let options
  try {
    options = parseE2eArgs(argv)
  } catch (error) {
    console.error(`error: ${(error as Error).message}\n\n${E2E_USAGE}`)
    return 2
  }
  await access(options.coreBinary).catch(() => {
    throw new Error(`core binary not found: ${options.coreBinary}`)
  })
  const version = await hostPodman.host(['--version'])
  if (version.code !== 0) throw new Error('podman is not available')

  const results = new Map<string, Awaited<ReturnType<typeof runRelease>>>()
  await Promise.all(
    options.releases.map(async (target) => {
      const list = await runRelease(target, options, (line) =>
        consola.log(line),
      )
      results.set(target.release, list)
    }),
  )
  // Keep the column order of the request, not the order the releases finished in.
  const ordered: ReleaseResults = new Map(
    options.releases.map((target) => [
      target.release,
      results.get(target.release) ?? [],
    ]),
  )
  console.log(`\n${formatResultTable(ordered)}\n`)
  const details = formatDetails(ordered)
  if (details) console.log(`${details}\n`)
  const counts = countByStatus(ordered)
  console.log(
    `${counts.PASS} passed, ${counts.FAIL} failed, ${counts.SKIP} skipped`,
  )
  return hasFailures(ordered) ? 1 : 0
}

if (import.meta.main) {
  process.exitCode = await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    return 2
  })
}
