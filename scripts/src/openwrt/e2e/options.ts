/**
 * Command-line options and per-release container facts for the OpenWrt podman E2E harness.
 */

import path from 'node:path'
import type { OpenWrtPackageFormat, OpenWrtReleaseLine } from '../matrix.ts'

export interface E2eReleaseTarget {
  release: OpenWrtReleaseLine
  image: string
  packageFormat: OpenWrtPackageFormat
  /** Directory name below `--packages-dir`. */
  packagesSubdir: string
}

export const E2E_ARCH = 'x86_64'

export const E2E_RELEASES: readonly E2eReleaseTarget[] = [
  {
    release: '24.10',
    image: 'docker.io/immortalwrt/rootfs:x86_64-openwrt-24.10',
    packageFormat: 'ipk',
    packagesSubdir: `24.10-${E2E_ARCH}`,
  },
  {
    release: '25.12',
    image: 'docker.io/openwrt/rootfs:x86_64-openwrt-25.12',
    packageFormat: 'apk',
    packagesSubdir: `25.12-${E2E_ARCH}`,
  },
  {
    release: '26',
    // docker.io/openwrt/rootfs:x86_64-snapshot is a 2023 opkg image; the apk snapshot is on ghcr.
    image: 'ghcr.io/openwrt/rootfs:x86-64',
    packageFormat: 'apk',
    packagesSubdir: `26-${E2E_ARCH}`,
  },
]

export interface E2eOptions {
  releases: E2eReleaseTarget[]
  packagesDir: string
  coreBinary: string
  keep: boolean
  /** Check names to run; empty runs everything. Matches by exact name or `group.` prefix. */
  only: string[]
}

export const E2E_USAGE = `Usage: pnpm run ops openwrt e2e-podman --packages-dir <dir> --core <mihomo> [options]

  --release <24.10|25.12|26|all>  Release line to test (default: all)
  --packages-dir <dir>            Holds <release>-${E2E_ARCH}/ package directories
  --core <file>                   Static mihomo binary installed as the configured core_bin
  --only <name[,name]>            Run only these checks or check groups (e.g. tproxy)
  --keep                          Keep the container for debugging`

function takeValue(argv: readonly string[], index: number, flag: string) {
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} needs a value`)
  }
  return value
}

export function selectReleases(selector: string): E2eReleaseTarget[] {
  if (selector === 'all') return [...E2E_RELEASES]
  const target = E2E_RELEASES.find((entry) => entry.release === selector)
  if (!target) {
    throw new Error(
      `unknown release \`${selector}\` (expected ${E2E_RELEASES.map((entry) => entry.release).join(', ')} or all)`,
    )
  }
  return [target]
}

/** Parses `argv` (without the node and script entries); relative paths resolve against `cwd`. */
export function parseE2eArgs(
  argv: readonly string[],
  cwd: string = process.cwd(),
): E2eOptions {
  let selector = 'all'
  let packagesDir: string | undefined
  let coreBinary: string | undefined
  let keep = false
  const only: string[] = []

  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]
    switch (flag) {
      case '--release':
        selector = takeValue(argv, index++, flag)
        break
      case '--packages-dir':
        packagesDir = takeValue(argv, index++, flag)
        break
      case '--core':
        coreBinary = takeValue(argv, index++, flag)
        break
      case '--only':
        only.push(
          ...takeValue(argv, index++, flag)
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean),
        )
        break
      case '--keep':
        keep = true
        break
      default:
        throw new Error(`unknown argument \`${flag}\``)
    }
  }

  if (!packagesDir) throw new Error('--packages-dir is required')
  if (!coreBinary) throw new Error('--core is required')

  return {
    releases: selectReleases(selector),
    packagesDir: path.resolve(cwd, packagesDir),
    coreBinary: path.resolve(cwd, coreBinary),
    keep,
    only,
  }
}

/** True when `name` is selected by the `--only` filters (all checks when there are none). */
export function isCheckSelected(
  name: string,
  only: readonly string[],
): boolean {
  return (
    only.length === 0 ||
    only.some((filter) => name === filter || name.startsWith(`${filter}.`))
  )
}
