import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import * as path from 'node:path'
import { globby } from 'globby'
import { consola } from '../shared/logger.ts'
import { $ } from '../shared/shell.ts'

// create-dmg puts .background beyond the window's right edge. Finder includes
// that hidden item's saved location when calculating its horizontal scroll range.
export function containBackgroundIcon(bytes: Uint8Array): Uint8Array {
  const marker = new Uint8Array([
    0,
    0,
    0,
    11,
    ...Array.from('.background').flatMap((char) => [0, char.charCodeAt(0)]),
    ...new TextEncoder().encode('Ilocblob'),
    0,
    0,
    0,
    16,
  ])
  const result = bytes.slice()
  const view = new DataView(result.buffer)
  let found = false
  for (let i = 0; i <= bytes.length - marker.length - 16; i++) {
    if (!marker.every((value, offset) => bytes[i + offset] === value)) continue
    // Keep the record and its allocation unchanged; only replace the x/y values.
    // Leave room for the 128px icon and its label even with hidden files shown.
    view.setUint32(i + marker.length, 160)
    view.setUint32(i + marker.length + 4, 100)
    found = true
  }
  if (!found) throw new Error('Missing .background icon-location record')
  return result
}

export async function finalizeDmg(file: string) {
  const work = await mkdtemp(path.join(path.dirname(file), '.nyanpasu-dmg-'))
  const mount = path.join(work, 'mount')
  const writable = path.join(work, 'writable.dmg')
  const finished = path.join(work, 'finished.dmg')
  let attached = false
  try {
    await mkdir(mount)
    await $`hdiutil convert ${file} -format UDRW -o ${writable}`.quiet()
    await $`hdiutil attach ${writable} -readwrite -noautoopen -nobrowse -mountpoint ${mount}`.quiet()
    attached = true
    const store = path.join(mount, '.DS_Store')
    await writeFile(store, containBackgroundIcon(await readFile(store)))
    await $`hdiutil detach ${mount}`.quiet()
    attached = false
    await $`hdiutil convert ${writable} -format UDZO -o ${finished}`.quiet()
    await $`hdiutil verify ${finished}`.quiet()
    // Never replace the original until conversion and verification succeed.
    await rename(finished, file)
    consola.success(
      `Contained hidden background icon in ${path.basename(file)}`,
    )
  } finally {
    if (attached) await $`hdiutil detach ${mount}`.quiet()
    await rm(work, { recursive: true })
  }
}

if (import.meta.main) {
  if (process.platform !== 'darwin') {
    throw new Error('DMG finalization requires macOS')
  }
  const files = process.argv.slice(2).length
    ? process.argv.slice(2).map((file) => path.resolve(file))
    : await globby('backend/target/**/bundle/dmg/*.dmg', { absolute: true })
  if (files.length === 0) throw new Error('No DMG packages found')
  for (const file of files) await finalizeDmg(file)
}
