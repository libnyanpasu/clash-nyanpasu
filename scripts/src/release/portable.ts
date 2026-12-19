import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import AdmZip from 'adm-zip'
import { execInherit } from '../shared/command.ts'
import { consola } from '../shared/logger.ts'
import { pathExists } from '../shared/path-exists.ts'

const FIXED_WEBVIEW_DIR = 'WebView2'
type WindowsBundleVariant = 'standard' | 'fixed-webview'

/**
 * Top-level items of a portable package. Every item is stored under its own
 * base name, whichever archive format packs it.
 */
export interface PortableContents {
  files: string[]
  directories: string[]
}

// The bundled WebView2 runtime dominates a fixed-webview package, and LZMA2
// packs it far smaller than deflate. The standard package stays ZIP so it opens
// without extra tools.
export function portableArchiveFormat(
  variant: WindowsBundleVariant,
): 'zip' | '7z' {
  return variant === 'fixed-webview' ? '7z' : 'zip'
}

export function portableArchiveName(
  version: string,
  rustArch: string,
  variant: WindowsBundleVariant,
): string {
  return `Clash.Nyanpasu_${version}_${rustArch}${
    variant === 'fixed-webview' ? '_fixed-webview' : ''
  }_portable.${portableArchiveFormat(variant)}`
}

export async function collectPortableContents(
  buildDir: string,
  tauriDir: string,
  variant: WindowsBundleVariant,
): Promise<PortableContents> {
  const configDir = path.join(buildDir, '.config')

  if (!(await pathExists(buildDir))) {
    throw new Error('could not found the release dir')
  }

  await mkdir(configDir, { recursive: true })
  await writeFile(path.join(configDir, 'PORTABLE'), '')

  let mainEntryPath = path.join(buildDir, 'Clash Nyanpasu.exe')
  if (!(await pathExists(mainEntryPath))) {
    mainEntryPath = path.join(buildDir, 'clash-nyanpasu.exe')
  }
  const files = [
    mainEntryPath,
    ...[
      'mihomo.exe',
      'mihomo-alpha.exe',
      'nyanpasu-service.exe',
      'nyanpasu-cli.exe',
      'clash-rs.exe',
      'clash-rs-alpha.exe',
      'meow.exe',
      'meow-alpha.exe',
    ].map((name) => path.join(buildDir, name)),
  ]
  const directories = ['resources', 'skills', 'completions'].map((name) =>
    path.join(buildDir, name),
  )

  if (variant === 'fixed-webview') {
    const webviewPath = path.join(tauriDir, FIXED_WEBVIEW_DIR)
    if (!(await pathExists(path.join(webviewPath, 'msedgewebview2.exe')))) {
      throw new Error('WebView2 runtime not found')
    }
    directories.push(webviewPath)
  }

  directories.push(configDir)
  return { files, directories }
}

export function createPortableZip(contents: PortableContents): AdmZip {
  const zip = new AdmZip()
  for (const file of contents.files) zip.addLocalFile(file)
  for (const directory of contents.directories) {
    zip.addLocalFolder(directory, path.basename(directory))
  }
  return zip
}

// `7z` is on the PATH of the GitHub-hosted Windows runners. Given absolute
// paths it stores each item under its base name, as the ZIP writer does.
export async function createPortable7z(
  contents: PortableContents,
  archiveFile: string,
): Promise<void> {
  // `7z a` updates an existing archive instead of replacing it.
  await rm(archiveFile, { force: true })
  await execInherit('7z', {
    args: [
      'a',
      '-t7z',
      '-mx9',
      '-bd',
      archiveFile,
      ...contents.files,
      ...contents.directories,
    ],
  })
}

async function resolvePortable() {
  if (process.platform !== 'win32') return

  const cwd = process.cwd()
  const rustArch = process.env['RUST_ARCH'] ?? 'x86_64'
  const variant = process.argv.slice(2).includes('--fixed-webview')
    ? 'fixed-webview'
    : 'standard'
  const buildDir =
    rustArch === 'x86_64'
      ? 'backend/target/release'
      : `backend/target/${rustArch}-pc-windows-msvc/release`
  const contents = await collectPortableContents(
    path.join(cwd, buildDir),
    path.join(cwd, 'backend/tauri'),
    variant,
  )

  const packageJson = JSON.parse(
    await readFile(path.join(cwd, 'package.json'), 'utf8'),
  )
  const archiveFile = path.join(
    cwd,
    portableArchiveName(packageJson.version, rustArch, variant),
  )
  if (portableArchiveFormat(variant) === '7z') {
    await createPortable7z(contents, archiveFile)
  } else {
    createPortableZip(contents).writeZip(archiveFile)
  }

  consola.success(
    `create portable ${portableArchiveFormat(variant)} successfully`,
  )
}

if (import.meta.main) {
  resolvePortable().catch((err) => {
    consola.error(err)
    process.exit(1)
  })
}
