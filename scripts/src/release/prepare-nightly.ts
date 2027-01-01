import { readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { merge } from 'es-toolkit'
import { runCommand } from '../shared/command.ts'
import { consola } from '../shared/logger.ts'
import { linuxPackageVersions } from './prepare-release.ts'

const cwd = process.cwd()
const TAURI_APP_DIR = path.join(cwd, 'backend/tauri')
const TAURI_DEV_APP_CONF_PATH = path.join(
  TAURI_APP_DIR,
  'tauri.nightly.conf.json',
)
const TAURI_APP_CONF = path.join(TAURI_APP_DIR, 'tauri.conf.json')
const TAURI_DEV_APP_OVERRIDES_PATH = path.join(
  TAURI_APP_DIR,
  'overrides/nightly.conf.json',
)
const NYANPASU_PACKAGE_JSON_PATH = path.join(
  cwd,
  'frontend/nyanpasu/package.json',
)
const ROOT_PACKAGE_JSON_PATH = path.join(cwd, 'package.json')

const isWindows = process.argv.slice(2).includes('--windows')
const isMSI = process.argv.slice(2).includes('--msi')
const isLinux = process.argv.slice(2).includes('--linux')
const disableUpdater = process.argv.slice(2).includes('--disable-updater')

/**
 * The version Linux packages are built from. A commit hash has no order, so
 * dpkg and rpm order nightlies by the commit time, which every build job of one
 * commit agrees on. The hash only identifies the build; `g` keeps an all-digit
 * hash with a leading zero valid semver.
 */
export function nightlyLinuxVersion(
  baseVersion: string,
  commitTime: Date,
  shortHash: string,
) {
  const timestamp = commitTime.toISOString().replace(/\D/g, '').slice(0, 14)
  return `${baseVersion}-alpha.${timestamp}.g${shortHash}`
}

async function main() {
  consola.debug('Read config...')
  const tauriAppConf = JSON.parse(await readFile(TAURI_APP_CONF, 'utf8'))
  const tauriAppOverrides = JSON.parse(
    await readFile(TAURI_DEV_APP_OVERRIDES_PATH, 'utf8'),
  )
  const tauriConf = merge(tauriAppConf, tauriAppOverrides)
  const packageJson = JSON.parse(
    await readFile(NYANPASU_PACKAGE_JSON_PATH, 'utf8'),
  )
  const rootPackageJson = JSON.parse(
    await readFile(ROOT_PACKAGE_JSON_PATH, 'utf8'),
  )

  if (isWindows) {
    tauriConf.bundle.active = false
    tauriConf.bundle.targets = []
  }

  if (disableUpdater) {
    tauriConf.bundle.createUpdaterArtifacts = false
  }

  consola.debug('Get current git short hash')
  const gitResult = await runCommand('git', {
    args: ['log', '-1', '--format=%H %ct', 'HEAD'],
    stdout: 'piped',
  })
  const [commitHash, commitSeconds] = gitResult.stdout
    .toString('utf8')
    .trim()
    .split(' ')
  // `--short` scales with the clone's object count, so shallow build jobs and
  // the full-history updater job disagree; the signed version must match both.
  const GIT_SHORT_HASH = commitHash.slice(0, 7)
  consola.debug(`Current git short hash: ${GIT_SHORT_HASH}`)

  const version = `${tauriConf.version}-alpha+${GIT_SHORT_HASH}`
  consola.debug('Write tauri version to tauri.nightly.conf.json')
  if (isLinux) {
    // Packaged like a prerelease; `finalize-linux --nightly` sets the deb
    // Version and file names afterwards.
    const { tauriVersion, rpmRelease } = linuxPackageVersions(
      nightlyLinuxVersion(
        tauriConf.version,
        new Date(Number(commitSeconds) * 1000),
        GIT_SHORT_HASH,
      ),
    )
    tauriConf.version = tauriVersion
    tauriConf.bundle.linux.rpm = {
      ...tauriConf.bundle.linux.rpm,
      release: rpmRelease,
    }
  } else if (!isMSI) {
    // The Windows installer records this SemVer for downgrade checks.
    // A numeric Nightly would outrank beta releases of the same version.
    tauriConf.version = version
  }
  await writeFile(TAURI_DEV_APP_CONF_PATH, JSON.stringify(tauriConf, null, 2))
  consola.debug('tauri.nightly.conf.json updated')

  consola.debug('Write tauri version to package.json')
  packageJson.version = version
  await writeFile(
    NYANPASU_PACKAGE_JSON_PATH,
    JSON.stringify(packageJson, null, 2),
  )
  rootPackageJson.version = version
  await writeFile(
    ROOT_PACKAGE_JSON_PATH,
    JSON.stringify(rootPackageJson, null, 2),
  )
  consola.debug('package.json updated')
}

if (import.meta.main) {
  main()
}
