import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { globby } from 'globby'
import { runCommand } from '../shared/command.ts'
import { consola } from '../shared/logger.ts'
import { linuxPackageVersions } from './prepare-release.ts'

// Release and nightly builds bundle Linux packages as `X.Y.Z` (see
// prepare-release.ts and prepare-nightly.ts). This sets the deb Version to its
// prerelease form and puts the prerelease back into the deb and AppImage file
// names. Run it after the updater archive has been re-signed and before
// checksums are computed. Pass `--nightly` for a nightly build.

const decoder = new TextDecoder()

async function run(command: string, args: string[], cwd?: string) {
  const output = await runCommand(command, {
    args,
    cwd,
    stdout: 'piped',
    stderr: 'piped',
  })
  if (!output.success) {
    throw new Error(
      `${command} ${args.join(' ')} failed: ${decoder.decode(output.stderr)}`,
    )
  }
  return decoder.decode(output.stdout)
}

export function setControlVersion(control: string, version: string) {
  if (!/^Version: .*$/m.test(control)) {
    throw new Error('control file has no Version field')
  }
  return control.replace(/^Version: .*$/m, `Version: ${version}`)
}

export function releaseFileName(
  name: string,
  tauriVersion: string,
  version: string,
) {
  const bundled = `_${tauriVersion}_`
  if (!name.includes(bundled)) {
    throw new Error(`${name} does not carry the bundled version`)
  }
  return name.replace(bundled, `_${version}_`)
}

function tarCompression(member: string) {
  if (member.endsWith('.gz')) return ['-z']
  if (member.endsWith('.xz')) return ['-J']
  if (member.endsWith('.zst')) return ['--zstd']
  if (member.endsWith('.tar')) return []
  throw new Error(`unsupported deb control member ${member}`)
}

/** The prerelease `prepare-nightly --linux` split into the bundled config. */
export function nightlyPackageVersion(config: {
  version: string
  bundle: { linux: { rpm: { release: string } } }
}) {
  const { release } = config.bundle.linux.rpm
  if (!release.startsWith('0.alpha.')) {
    throw new Error(`rpm release "${release}" is not a nightly release`)
  }
  return `${config.version}-${release.slice('0.'.length)}`
}

export async function debVersion(deb: string) {
  return (await run('dpkg-deb', ['--field', deb, 'Version'])).trim()
}

/** Replaces only the control member, so `data.tar` and its md5sums stay intact. */
export async function setDebVersion(deb: string, version: string) {
  deb = path.resolve(deb)
  const control = (await run('ar', ['t', deb]))
    .split('\n')
    .find((member) => member.startsWith('control.tar'))
  if (!control) throw new Error(`${deb} has no control member`)

  const work = await mkdtemp(path.join(tmpdir(), 'nyanpasu-deb-'))
  try {
    const dir = path.join(work, 'control')
    await mkdir(dir)
    await run('ar', ['x', deb, control], work)
    await run('tar', ['-xf', control, '-C', dir], work)
    const controlFile = path.join(dir, 'control')
    await writeFile(
      controlFile,
      setControlVersion(await readFile(controlFile, 'utf8'), version),
    )
    await rm(path.join(work, control))
    await run(
      'tar',
      [
        '-c',
        ...tarCompression(control),
        '-f',
        control,
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '-C',
        dir,
        '.',
      ],
      work,
    )
    await run('ar', ['r', deb, control], work)
  } finally {
    await rm(work, { recursive: true })
  }

  const written = await debVersion(deb)
  if (written !== version) {
    throw new Error(`${deb} has Version ${written}, expected ${version}`)
  }
}

async function main() {
  const root = process.cwd()
  const readJson = async (file: string) =>
    JSON.parse(await readFile(path.join(root, file), 'utf8'))
  const version = process.argv.slice(2).includes('--nightly')
    ? nightlyPackageVersion(
        await readJson('backend/tauri/tauri.nightly.conf.json'),
      )
    : (await readJson('package.json')).version
  const { tauriVersion, debVersion: expected } = linuxPackageVersions(version)

  const debs = await globby('backend/target/**/bundle/deb/*.deb', {
    cwd: root,
    absolute: true,
  })
  if (debs.length === 0) throw new Error('No deb packages found')
  for (const deb of debs) {
    if ((await debVersion(deb)) !== expected) {
      await setDebVersion(deb, expected)
      consola.success(`Set ${path.basename(deb)} Version to ${expected}`)
    }
  }

  await renameLinuxBundles(root, tauriVersion, version)
}

export async function renameLinuxBundles(
  root: string,
  tauriVersion: string,
  version: string,
) {
  if (version === tauriVersion) return
  const bundles = await globby(
    [
      'backend/target/**/bundle/deb/*.deb',
      'backend/target/**/bundle/appimage/*.AppImage',
      'backend/target/**/bundle/appimage/*.AppImage.tar.gz',
      'backend/target/**/bundle/appimage/*.AppImage.tar.gz.sig',
      'backend/target/**/bundle/appimage/*.AppImage.tar.gz.core-compat.json',
    ],
    { cwd: root, absolute: true },
  )
  for (const file of bundles) {
    const renamed = path.join(
      path.dirname(file),
      releaseFileName(path.basename(file), tauriVersion, version),
    )
    await rename(file, renamed)
    consola.success(
      `Renamed ${path.basename(file)} to ${path.basename(renamed)}`,
    )
  }
}

if (import.meta.main) {
  main().catch((err) => {
    consola.error(err)
    process.exit(1)
  })
}
