/**
 * Runs the E2E check list against one OpenWrt container.
 */

import { readdir } from 'node:fs/promises'
import path from 'node:path'
import {
  CORE_CHECKS,
  DIAGNOSTICS_CHECKS,
  RESOURCE_CHECKS,
} from './checks-core.ts'
import { BOOT_CHECKS, PACKAGE_CHECKS } from './checks-lifecycle.ts'
import { LUCI_CHECKS } from './checks-luci.ts'
import { NET_CHECKS } from './checks-net.ts'
import { PROCD_CHECKS, SETUP_CHECKS, UBUS_CHECKS } from './checks-setup.ts'
import { waitFor, type E2eCheck, type E2eContext } from './helpers.ts'
import {
  isCheckSelected,
  type E2eOptions,
  type E2eReleaseTarget,
} from './options.ts'
import {
  buildRunArgs,
  Container,
  containerName,
  hostPodman,
  selectPackageFiles,
} from './podman.ts'
import { CheckSkipped, type CheckResult } from './report.ts'

/** Execution order; later groups rely on the service and profile the earlier ones set up. */
export const ALL_CHECKS: readonly E2eCheck[] = [
  ...SETUP_CHECKS,
  ...PROCD_CHECKS,
  ...UBUS_CHECKS,
  ...CORE_CHECKS,
  ...RESOURCE_CHECKS,
  ...DIAGNOSTICS_CHECKS,
  ...LUCI_CHECKS,
  ...NET_CHECKS,
  ...BOOT_CHECKS,
  ...PACKAGE_CHECKS,
]

/** Checks that run whatever `--only` selects, because every other check builds on them. */
const PREREQUISITES = new Set([
  'install.deps',
  'install.packages',
  'procd.uid-650',
])

export function selectChecks(only: readonly string[]): E2eCheck[] {
  return ALL_CHECKS.filter(
    (check) =>
      PREREQUISITES.has(check.name) || isCheckSelected(check.name, only),
  )
}

export function failureResults(
  checks: readonly E2eCheck[],
  reason: string,
): CheckResult[] {
  return checks.map((check) => ({
    name: check.name,
    status: 'FAIL',
    detail: reason,
  }))
}

async function bootContainer(container: Container) {
  await waitFor(
    'procd to finish booting',
    async () =>
      (await container.exec('logread 2>/dev/null | grep -q "init complete"'))
        .code === 0,
    { timeoutMs: 90_000, intervalMs: 1_000 },
  )
}

export async function runRelease(
  target: E2eReleaseTarget,
  options: E2eOptions,
  log: (line: string) => void,
): Promise<CheckResult[]> {
  const checks = selectChecks(options.only)
  const packagesDir = path.join(options.packagesDir, target.packagesSubdir)
  let packageFiles: Record<string, string>
  try {
    packageFiles = selectPackageFiles(
      await readdir(packagesDir),
      target.packageFormat,
    )
  } catch (error) {
    return failureResults(
      checks,
      `packages: ${(error as Error).message} (${packagesDir})`,
    )
  }

  const container = new Container(containerName(target.release, process.pid))
  const started = await hostPodman.host(
    buildRunArgs(container.name, target.image),
  )
  if (started.code !== 0) {
    return failureResults(
      checks,
      `podman run failed: ${started.output.slice(0, 300)}`,
    )
  }
  const results: CheckResult[] = []
  try {
    await bootContainer(container)
    const ctx: E2eContext = {
      target,
      container,
      packagesDir,
      packageFiles,
      coreBinary: options.coreBinary,
      state: { workarounds: [], netdConfigWrittenByHand: false },
    }
    let aborted: string | undefined
    for (const check of checks) {
      if (aborted) {
        results.push({ name: check.name, status: 'SKIP', detail: aborted })
        continue
      }
      const result = await runCheck(check, ctx)
      results.push(result)
      log(
        `[${target.release}] ${result.status} ${check.name}${result.detail ? `: ${firstLine(result.detail)}` : ''}`,
      )
      if (result.status === 'FAIL' && check.critical)
        aborted = `aborted after ${check.name} failed`
    }
  } catch (error) {
    results.push({
      name: 'harness',
      status: 'FAIL',
      detail: (error as Error).message,
    })
  } finally {
    if (options.keep) {
      log(
        `[${target.release}] container kept: podman exec -it ${container.name} sh`,
      )
    } else {
      await container.remove()
    }
  }
  return results
}

async function runCheck(
  check: E2eCheck,
  ctx: E2eContext,
): Promise<CheckResult> {
  try {
    const note = await check.run(ctx)
    return { name: check.name, status: 'PASS', detail: note ?? '' }
  } catch (error) {
    if (error instanceof CheckSkipped) {
      return { name: check.name, status: 'SKIP', detail: error.message }
    }
    return {
      name: check.name,
      status: 'FAIL',
      detail: (error as Error).message,
    }
  }
}

function firstLine(text: string): string {
  const line = text.split('\n')[0] ?? ''
  return line.length > 160 ? `${line.slice(0, 160)}...` : line
}
