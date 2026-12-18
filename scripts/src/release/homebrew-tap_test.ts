import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  renderCask,
  renderTapReadme,
  selectMacosAssets,
} from './homebrew-tap.ts'

const ARM_DIGEST = `sha256:${'a'.repeat(64)}`
const INTEL_DIGEST = `sha256:${'b'.repeat(64)}`

describe('selectMacosAssets', () => {
  it('selects matching stable aarch64 and x64 DMGs', () => {
    const selected = selectMacosAssets('stable', [
      {
        name: 'Clash.Nyanpasu_2.0.1_aarch64.dmg',
        browser_download_url: 'https://example.com/arm.dmg',
        digest: ARM_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.1_x64.dmg',
        browser_download_url: 'https://example.com/x64.dmg',
        digest: INTEL_DIGEST,
      },
    ])

    assert.equal(selected.caskToken, 'clash-nyanpasu')
    assert.equal(selected.caskVersion, '2.0.1')
    assert.equal(selected.armSha256, 'a'.repeat(64))
    assert.equal(selected.intelSha256, 'b'.repeat(64))
  })

  it('encodes nightly DMG version and commit hash as Homebrew CSV version', () => {
    const selected = selectMacosAssets('nightly', [
      {
        name: 'Clash.Nyanpasu_2.0.2-alpha+021e2ae_aarch64.dmg',
        browser_download_url: 'https://example.com/arm.dmg',
        digest: ARM_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.2-alpha+021e2ae_x64.dmg',
        browser_download_url: 'https://example.com/x64.dmg',
        digest: INTEL_DIGEST,
      },
    ])

    assert.equal(selected.caskToken, 'clash-nyanpasu@nightly')
    assert.equal(selected.caskVersion, '2.0.2-alpha,021e2ae')
  })

  it('rejects mismatched nightly commit hashes across architectures', () => {
    assert.throws(
      () =>
        selectMacosAssets('nightly', [
          {
            name: 'Clash.Nyanpasu_2.0.2-alpha+021e2ae_aarch64.dmg',
            browser_download_url: 'https://example.com/arm.dmg',
            digest: ARM_DIGEST,
          },
          {
            name: 'Clash.Nyanpasu_2.0.2-alpha+deadbee_x64.dmg',
            browser_download_url: 'https://example.com/x64.dmg',
            digest: INTEL_DIGEST,
          },
        ]),
      /Mismatched/,
    )
  })
})

describe('renderCask', () => {
  it('renders the stable cask with preflight_steps and conflict declaration', () => {
    const selected = selectMacosAssets('stable', [
      {
        name: 'Clash.Nyanpasu_2.0.1_aarch64.dmg',
        browser_download_url: 'https://example.com/arm.dmg',
        digest: ARM_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.1_x64.dmg',
        browser_download_url: 'https://example.com/x64.dmg',
        digest: INTEL_DIGEST,
      },
    ])
    const cask = renderCask({
      selected,
      sourceRepo: 'libnyanpasu/clash-nyanpasu',
      homepage: 'https://nyanpasu.org',
      tag: 'v2.0.1',
    })

    assert.match(cask, /^cask "clash-nyanpasu" do\n/)
    assert.match(cask, /conflicts_with cask: "clash-nyanpasu@nightly"/)
    assert.match(cask, /depends_on macos: :monterey/)
    assert.match(
      cask,
      /preflight_steps do\n    run "xattr", args: \["-cr", "\{\{staged_path\}\}\/Clash Nyanpasu\.app"\]/,
    )
    assert.doesNotMatch(cask, /postflight do/)
    assert.match(cask, /strategy :github_latest/)
  })

  it('renders the nightly cask with version.csv URL interpolation', () => {
    const selected = selectMacosAssets('nightly', [
      {
        name: 'Clash.Nyanpasu_2.0.2-alpha+021e2ae_aarch64.dmg',
        browser_download_url: 'https://example.com/arm.dmg',
        digest: ARM_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.2-alpha+021e2ae_x64.dmg',
        browser_download_url: 'https://example.com/x64.dmg',
        digest: INTEL_DIGEST,
      },
    ])
    const cask = renderCask({
      selected,
      sourceRepo: 'libnyanpasu/clash-nyanpasu',
      homepage: 'https://nyanpasu.org',
      tag: 'pre-release',
    })

    assert.match(cask, /^cask "clash-nyanpasu@nightly" do\n/)
    assert.match(cask, /version "2\.0\.2-alpha,021e2ae"/)
    assert.match(
      cask,
      /releases\/download\/pre-release\/Clash\.Nyanpasu_#\{version\.csv\.first\}\+#\{version\.csv\.second\}_#\{arch\}\.dmg/,
    )
    assert.match(cask, /conflicts_with cask: "clash-nyanpasu"/)
    assert.match(cask, /skip "Rolling nightly build updated by CI"/)
  })
})

describe('renderTapReadme', () => {
  it('documents both stable and nightly install commands', () => {
    const readme = renderTapReadme({
      tapRepo: 'libnyanpasu/homebrew-tap',
      sourceRepo: 'libnyanpasu/clash-nyanpasu',
      homepage: 'https://nyanpasu.org',
    })
    assert.match(
      readme,
      /brew install --cask libnyanpasu\/tap\/clash-nyanpasu\n/,
    )
    assert.match(
      readme,
      /brew install --cask libnyanpasu\/tap\/clash-nyanpasu@nightly\n/,
    )
  })
})
