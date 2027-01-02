import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { AES_INSN_PATTERN, resolveObjdumpCommand } from './build-binaries.ts'
import {
  MUSL_BINARY_TARGETS,
  normalizeOpenWrtVersion,
  OPENWRT_BINARIES,
  OPENWRT_PACKAGES,
  OPENWRT_SDK_MATRIX,
  openWrtCompileMakeArgs,
  openWrtSdkCacheKey,
  openWrtSdkConfigOverrides,
  openWrtSdkMirrorUrls,
  resolveOpenWrtSdk,
  resolveSnapshotSdkFromSha256Sums,
} from './matrix.ts'

const WORKFLOW_PATH = path.join(
  WORKSPACE_ROOT,
  '.github',
  'workflows',
  'deps-build-openwrt.yaml',
)

const NIGHTLY_WORKFLOW_PATH = path.join(
  WORKSPACE_ROOT,
  '.github',
  'workflows',
  'target-dev-build.yaml',
)

test('OpenWrt SDK matrix covers 24.10 ipk, 25.12 apk and 26 snapshot apk across all 4 subarches', () => {
  assert.equal(OPENWRT_SDK_MATRIX.length, 12)
  const expectedSubarches = [
    'x86_64',
    'aarch64_generic',
    'aarch64_cortex-a53',
    'aarch64_cortex-a72',
  ]
  for (const release of ['24.10', '25.12', '26'] as const) {
    const entries = OPENWRT_SDK_MATRIX.filter(
      (entry) => entry.release === release,
    )
    assert.deepStrictEqual(
      entries.map((entry) => entry.subarch),
      expectedSubarches,
    )
    const expectedFormat = release === '24.10' ? 'ipk' : 'apk'
    const expectedChannel = release === '26' ? 'snapshot' : 'release'
    for (const entry of entries) {
      assert.equal(entry.packageFormat, expectedFormat)
      assert.equal(entry.sdkChannel, expectedChannel)
    }
  }
  assert.equal(
    new Set(
      OPENWRT_SDK_MATRIX.map((entry) => `${entry.release}/${entry.subarch}`),
    ).size,
    12,
  )
})

test('fixed release SDKs are fully pinned with URLs and SHA-256 digests', () => {
  for (const target of OPENWRT_SDK_MATRIX) {
    if (target.sdkChannel !== 'release') {
      continue
    }
    assert.match(target.sdkUrl, /^https:\/\/downloads\.openwrt\.org\//)
    assert.match(target.sdkUrl, /\.tar\.zst$/)
    assert.match(target.sdkSha256, /^[0-9a-f]{64}$/)
    const releaseVersion = target.release === '24.10' ? '24.10.1' : '25.12.0'
    const gccVersion = target.release === '24.10' ? '13.3.0' : '14.3.0'
    assert.match(
      target.sdkUrl,
      new RegExp(
        `/releases/${releaseVersion}/targets/${target.sdkTarget}/${target.sdkSubtarget}/openwrt-sdk-${releaseVersion}-${target.sdkTarget}-${target.sdkSubtarget}_gcc-${gccVersion}_musl\\.Linux-x86_64\\.tar\\.zst$`,
      ),
    )
    assert.deepStrictEqual(resolveOpenWrtSdk(target), {
      url: target.sdkUrl,
      sha256: target.sdkSha256,
    })
  }
})

test('snapshot SDKs resolve versionless archives for every subarch', () => {
  const cases = [
    {
      sdkTarget: 'x86',
      sdkSubtarget: '64',
      filename: 'openwrt-sdk-x86-64_gcc-15.3.0_musl.Linux-x86_64.tar.zst',
    },
    {
      sdkTarget: 'armsr',
      sdkSubtarget: 'armv8',
      filename: 'openwrt-sdk-armsr-armv8_gcc-15.3.0_musl.Linux-x86_64.tar.zst',
    },
    {
      sdkTarget: 'mediatek',
      sdkSubtarget: 'filogic',
      filename:
        'openwrt-sdk-mediatek-filogic_gcc-15.3.0_musl.Linux-x86_64.tar.zst',
    },
    {
      sdkTarget: 'bcm27xx',
      sdkSubtarget: 'bcm2711',
      filename:
        'openwrt-sdk-bcm27xx-bcm2711_gcc-15.3.0_musl.Linux-x86_64.tar.zst',
    },
  ] as const
  const sha256 = 'a'.repeat(64)
  for (const { sdkTarget, sdkSubtarget, filename } of cases) {
    const sha256Sums = [
      `${'b'.repeat(64)} *openwrt-imagebuilder-${sdkTarget}-${sdkSubtarget}.Linux-x86_64.tar.zst`,
      `${sha256} *${filename}`,
      `${'c'.repeat(64)} *openwrt-sdk-${sdkTarget}-${sdkSubtarget}_gcc-15.3.0_musl.Linux-x86_64.tar.zst.sha256`,
      `${'d'.repeat(64)} *openwrt-toolchain-${sdkTarget}-${sdkSubtarget}_gcc-15.3.0_musl.Linux-x86_64.tar.zst`,
    ].join('\n')
    assert.deepStrictEqual(
      resolveSnapshotSdkFromSha256Sums(sha256Sums, sdkTarget, sdkSubtarget),
      { filename, sha256 },
    )
    const target = OPENWRT_SDK_MATRIX.find(
      (entry) =>
        entry.release === '26' &&
        entry.sdkTarget === sdkTarget &&
        entry.sdkSubtarget === sdkSubtarget,
    )
    assert.ok(target)
    assert.equal(target.sdkChannel, 'snapshot')
    if (target.sdkChannel !== 'snapshot') {
      throw new Error('Expected snapshot SDK target')
    }
    assert.deepStrictEqual(resolveOpenWrtSdk(target, sha256Sums), {
      url: `${target.sdkSnapshotBaseUrl}/${filename}`,
      sha256,
    })
  }

  assert.throws(() =>
    resolveSnapshotSdkFromSha256Sums(
      `${sha256} *openwrt-sdk-x86-64_gcc-15.3.0_musl.Linux-x86_64.tar.zst\n`,
      'armsr',
      'armv8',
    ),
  )
})

test('zero-AES objdump selection and instruction matching cover both arches', () => {
  assert.equal(resolveObjdumpCommand('x86_64', 'x64'), 'objdump')
  assert.equal(resolveObjdumpCommand('x86_64', 'arm64'), 'objdump')
  assert.equal(
    resolveObjdumpCommand('aarch64', 'x64'),
    'aarch64-linux-gnu-objdump',
  )
  assert.equal(resolveObjdumpCommand('aarch64', 'arm64'), 'objdump')

  assert.equal(AES_INSN_PATTERN.test('aesenc %xmm0,%xmm1'), true)
  assert.equal(AES_INSN_PATTERN.test('vaesenc %ymm0,%ymm1'), true)
  assert.equal(AES_INSN_PATTERN.test('vaesimc %xmm0,%xmm1'), true)
  assert.equal(AES_INSN_PATTERN.test('aeskeygenassist $1,%xmm0,%xmm1'), true)
  assert.equal(AES_INSN_PATTERN.test('aese v0.16b, v1.16b'), true)
  assert.equal(AES_INSN_PATTERN.test('aesd v0.16b, v1.16b'), true)
  assert.equal(AES_INSN_PATTERN.test('aesmc v0.16b, v1.16b'), true)
  assert.equal(AES_INSN_PATTERN.test('aesimc v0.16b, v1.16b'), true)
  assert.equal(AES_INSN_PATTERN.test('add v0.16b, v1.16b, v2.16b'), false)
})

test('workflow matrix builds the canonical apk targets without duplicated URLs', async () => {
  const workflow = await readFile(WORKFLOW_PATH, 'utf8')
  assert.match(workflow, /name: '\[Reusable\] Build OpenWrt Packages'/)
  assert.doesNotMatch(workflow, /sdk_url:/)
  assert.doesNotMatch(workflow, /downloads\.openwrt\.org/)
  assert.match(workflow, /continue-on-error: \${{ matrix\.release == '26' }}/)

  const packageMatrixStart = workflow.indexOf('  package-sdk:')
  const includeStart = workflow.indexOf('include:', packageMatrixStart)
  const stepsStart = workflow.indexOf('steps:', includeStart)
  assert.ok(packageMatrixStart >= 0)
  assert.ok(includeStart > packageMatrixStart)
  assert.ok(stepsStart > includeStart)
  const workflowEntries = [
    ...workflow
      .slice(includeStart, stepsStart)
      .matchAll(
        /- release: '([^']+)'\s+subarch: ([^\s]+)\s+musl_arch: ([^\s]+)/g,
      ),
  ].map((match) => ({
    release: match[1],
    subarch: match[2],
    muslArch: match[3],
  }))
  const builtTargets = OPENWRT_SDK_MATRIX.filter(
    (entry) => entry.packageFormat === 'apk',
  )
  assert.equal(workflowEntries.length, 8)
  assert.deepStrictEqual(
    workflowEntries.map((entry) => `${entry.release}/${entry.subarch}`),
    builtTargets.map((entry) => `${entry.release}/${entry.subarch}`),
  )
  for (const entry of workflowEntries) {
    const target = OPENWRT_SDK_MATRIX.find(
      (candidate) =>
        candidate.release === entry.release &&
        candidate.subarch === entry.subarch,
    )
    assert.ok(target)
    assert.equal(entry.muslArch, target.muslArch)
  }
  assert.match(workflow, /pnpm run ops openwrt package-sdk --resolve-sdk/)
})

test('only 25.12.0 SDK targets define Tier-2 mirrors and a cache key', () => {
  for (const target of OPENWRT_SDK_MATRIX) {
    const mirrors = openWrtSdkMirrorUrls(target)
    const cacheKey = openWrtSdkCacheKey(target)
    if (target.release === '25.12' && target.sdkChannel === 'release') {
      assert.ok(mirrors.length >= 2)
      const suffix = target.sdkUrl.slice('https://downloads.openwrt.org'.length)
      for (const mirrorUrl of mirrors) {
        assert.match(mirrorUrl, /^https:\/\//)
        assert.ok(mirrorUrl.endsWith(suffix), mirrorUrl)
      }
      assert.equal(
        cacheKey,
        `openwrt-sdk-25.12-${target.subarch}-${target.sdkSha256}`,
      )
    } else {
      assert.deepStrictEqual(mirrors, [])
      assert.equal(cacheKey, undefined)
    }
  }
})

test('OpenWrt workflows cache 25.12.0 SDKs and delegate downloads to package-sdk', async () => {
  const workflow = await readFile(WORKFLOW_PATH, 'utf8')
  const start = workflow.indexOf('Resolve OpenWrt SDK')
  const end = workflow.indexOf('Package OpenWrt artifacts', start)
  assert.ok(start >= 0 && end > start)
  const download = workflow.slice(start, end)

  assert.match(
    download,
    /Cache OpenWrt 25\.12 SDK\s+if: matrix\.release == '25\.12'\s+uses: actions\/cache@v6\.1\.0/,
  )
  assert.match(download, /key: \${{ steps\.sdk\.outputs\.cache_key }}/)
  assert.match(
    download,
    /pnpm run ops openwrt package-sdk --download-sdk --release "\${{ matrix\.release }}" --subarch "\${{ matrix\.subarch }}" --url "\$SDK_URL" --sha256 "\$SDK_SHA256" --out \/tmp\/openwrt-sdk\.tar\.zst/,
  )
  assert.doesNotMatch(download, /\bcurl\b/)
  assert.ok(
    download.indexOf('tar --zstd -xf /tmp/openwrt-sdk.tar.zst') >
      download.indexOf('--download-sdk'),
  )

  const nightly = await readFile(NIGHTLY_WORKFLOW_PATH, 'utf8')
  const publishStart = nightly.indexOf('  publish_openwrt_repo_nightly:')
  const publishEnd = nightly.indexOf('  telegram:', publishStart)
  assert.ok(publishStart >= 0 && publishEnd > publishStart)
  const publishJob = nightly.slice(publishStart, publishEnd)

  assert.match(
    publishJob,
    /Restore OpenWrt 25\.12 SDK cache\s+uses: actions\/cache\/restore@v6\.1\.0/,
  )
  assert.match(publishJob, /key: \${{ steps\.sdk\.outputs\.cache_key }}/)
  assert.match(
    publishJob,
    /pnpm run ops openwrt package-sdk --download-sdk --release 25\.12 --subarch x86_64 --url "\$SDK_URL" --sha256 "\$SDK_SHA256" --out \/tmp\/openwrt-sdk\.tar\.zst/,
  )
  assert.doesNotMatch(publishJob, /\bcurl\b/)
})

test('musl binary workflow builds aarch64 natively against musl headers', async () => {
  const workflow = await readFile(WORKFLOW_PATH, 'utf8')
  const muslJobStart = workflow.indexOf('  build-musl-binaries:')
  const webuiJobStart = workflow.indexOf('  build-webui-gzip:')
  assert.ok(muslJobStart >= 0 && webuiJobStart > muslJobStart)
  const muslJob = workflow.slice(muslJobStart, webuiJobStart)

  assert.match(muslJob, /runs-on: \${{ matrix\.runner }}/)
  assert.match(muslJob, /- arch: x86_64\s+runner: ubuntu-24\.04/)
  assert.match(muslJob, /- arch: aarch64\s+runner: ubuntu-24\.04-arm/)
  assert.match(muslJob, /CC_aarch64_unknown_linux_musl: musl-gcc/)
  assert.doesNotMatch(muslJob, /aarch64-linux-gnu-gcc/)
})

test('tproxy Makefile re-registers firewall on postinst and cleans it on prerm', async () => {
  const makefile = await readFile(
    path.join(WORKSPACE_ROOT, 'openwrt', 'nyanpasu-tproxy', 'Makefile'),
    'utf8',
  )
  const postinst =
    /define Package\/nyanpasu-tproxy\/postinst\n([\s\S]*?)\nendef/.exec(
      makefile,
    )
  assert.ok(postinst)
  assert.match(postinst[1], /\[ -n "\$\$\{IPKG_INSTROOT\}" \] && exit 0/)
  assert.match(postinst[1], /if ! uci -q get firewall\.nyanpasu/)
  assert.match(postinst[1], /set firewall\.nyanpasu=include/)
  assert.match(postinst[1], /set firewall\.nyanpasu\.type='script'/)
  assert.match(
    postinst[1],
    /set firewall\.nyanpasu\.path='\/usr\/share\/nyanpasu\/fw4-include\.sh'/,
  )
  assert.match(postinst[1], /set firewall\.nyanpasu\.fw4_compatible='1'/)
  assert.match(postinst[1], /set firewall\.nyanpasu\.enabled='1'/)
  assert.match(postinst[1], /commit firewall/)

  const prerm =
    /define Package\/nyanpasu-tproxy\/prerm\n([\s\S]*?)\nendef/.exec(makefile)
  assert.ok(prerm)
  assert.match(prerm[1], /nyanpasu-netd stop/)
  assert.match(prerm[1], /nyanpasu-netd cleanup/)
  assert.match(prerm[1], /uci -q delete firewall\.nyanpasu/)
  assert.match(prerm[1], /uci -q commit firewall/)
})

test('musl binary targets explicitly disable hardware AES and keep CLI keyless', () => {
  for (const spec of Object.values(MUSL_BINARY_TARGETS)) {
    assert.match(spec.rustflags, /-aes/)
    assert.doesNotMatch(spec.rustflags, /\+aes/)
    const cli = spec.binaries.find((bin) => bin.binName === 'nyanpasu-cli')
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
})

test('package-sdk CLI accepts pnpm-forwarded leading "--" in --resolve-sdk mode', () => {
  const scriptPath = path.join(
    WORKSPACE_ROOT,
    'scripts',
    'src',
    'openwrt',
    'package-sdk.ts',
  )
  const result = spawnSync(
    process.execPath,
    [
      scriptPath,
      '--',
      '--resolve-sdk',
      '--release',
      '24.10',
      '--subarch',
      'x86_64',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^url=https:\/\/downloads\.openwrt\.org\//m)
  assert.match(result.stdout, /^sha256=[0-9a-f]{64}$/m)
  assert.doesNotMatch(result.stdout, /^cache_key=/m)

  const release2512 = spawnSync(
    process.execPath,
    [
      scriptPath,
      '--',
      '--resolve-sdk',
      '--release',
      '25.12',
      '--subarch',
      'x86_64',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(release2512.status, 0, release2512.stderr)
  assert.match(
    release2512.stdout,
    /^cache_key=openwrt-sdk-25\.12-x86_64-[0-9a-f]{64}$/m,
  )
})

test('only binaries without aws-lc are held to the zero-AES instruction scan', () => {
  const scanned = OPENWRT_BINARIES.filter(
    (bin) => !bin.linksRuntimeDispatchedAes,
  ).map((bin) => bin.binName)
  assert.deepEqual(scanned, ['nyanpasu-rpcd', 'nyanpasu-netd'])
})

test('every package compiles without dependencies and LuCI builds its host translation tool first', () => {
  for (const pkg of OPENWRT_PACKAGES) {
    const steps = openWrtCompileMakeArgs(pkg)
    const last = steps.at(-1)
    assert.deepEqual(last, [
      `package/nyanpasu-feed/${pkg}/compile`,
      'NO_DEPS=1',
      'V=s',
    ])
    assert.equal(
      steps.length,
      pkg === 'luci-app-nyanpasu' ? 2 : 1,
      `${pkg} build steps`,
    )
  }
  assert.deepEqual(openWrtCompileMakeArgs('luci-app-nyanpasu')[0], [
    'package/feeds/luci/luci-base/host/compile',
    'V=s',
  ])
})

test('apk SDKs drop per-package signing, which NO_DEPS builds cannot provide a key for', () => {
  assert.deepEqual(openWrtSdkConfigOverrides('apk'), [
    '# CONFIG_SIGN_EACH_PACKAGE is not set',
  ])
  assert.deepEqual(openWrtSdkConfigOverrides('ipk'), [])
})
