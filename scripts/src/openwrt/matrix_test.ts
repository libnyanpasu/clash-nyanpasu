import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  MUSL_BINARY_TARGETS,
  normalizeOpenWrtVersion,
  OPENWRT_PACKAGES,
  OPENWRT_SDK_MATRIX,
} from './matrix.ts'

test('OpenWrt SDK matrix covers 24.10 ipk and 25.12 apk across all 4 subarches', () => {
  assert.equal(OPENWRT_SDK_MATRIX.length, 8)
  const expectedSubarches = [
    'x86_64',
    'aarch64_generic',
    'aarch64_cortex-a53',
    'aarch64_cortex-a72',
  ]
  for (const release of ['24.10', '25.12'] as const) {
    const entries = OPENWRT_SDK_MATRIX.filter((e) => e.release === release)
    assert.deepStrictEqual(
      entries.map((e) => e.subarch),
      expectedSubarches,
    )
    const expectedFmt = release === '24.10' ? 'ipk' : 'apk'
    for (const entry of entries) {
      assert.equal(entry.packageFormat, expectedFmt)
    }
  }
})

test('musl binary targets explicitly disable hardware AES and keep CLI keyless', () => {
  for (const spec of Object.values(MUSL_BINARY_TARGETS)) {
    assert.match(spec.rustflags, /-aes/)
    assert.doesNotMatch(spec.rustflags, /\+aes/)
    const cli = spec.binaries.find((b) => b.binName === 'nyanpasu-cli')
    assert.equal(cli?.noDefaultFeatures, true)
  }
})

test('normalizeOpenWrtVersion enforces strict apk-safe SemVer and rejects bare git hashes', () => {
  assert.equal(normalizeOpenWrtVersion('v2.0.1'), '2.0.1')
  assert.equal(normalizeOpenWrtVersion('2.1.0-rc.2'), '2.1.0_rc2')
  assert.equal(normalizeOpenWrtVersion('v2.1.0-beta1'), '2.1.0_beta1')
  assert.throws(() => normalizeOpenWrtVersion('2.0.1-g409a0e458'))
  assert.throws(() => normalizeOpenWrtVersion('409a0e458'))
})

test('all 4 OpenWrt package Makefiles exist and obey dependency invariants', async () => {
  for (const pkg of OPENWRT_PACKAGES) {
    const makefile = await readFile(
      path.join(WORKSPACE_ROOT, 'openwrt', pkg, 'Makefile'),
      'utf8',
    )
    assert.match(makefile, new RegExp(`PKG_NAME:=${pkg}`))
  }
  const luciMakefile = await readFile(
    path.join(WORKSPACE_ROOT, 'openwrt', 'luci-app-nyanpasu', 'Makefile'),
    'utf8',
  )
  assert.doesNotMatch(luciMakefile, /rpcd-mod-ucode/)
  const mainMakefile = await readFile(
    path.join(WORKSPACE_ROOT, 'openwrt', 'nyanpasu', 'Makefile'),
    'utf8',
  )
  assert.match(mainMakefile, /USERID:=nyanpasu=650:nyanpasu=650/)
  assert.match(mainMakefile, /\+ca-bundle/)
  const tproxyMakefile = await readFile(
    path.join(WORKSPACE_ROOT, 'openwrt', 'nyanpasu-tproxy', 'Makefile'),
    'utf8',
  )
  assert.match(tproxyMakefile, /Package\/nyanpasu-tproxy\/prerm/)
  assert.match(tproxyMakefile, /nyanpasu-netd cleanup/)
})
