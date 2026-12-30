import { describe, expect, it } from 'vitest'
import {
  buildPreviewFrameUrl,
  selectActiveVersionId,
} from '@/studio/preview-pane'

describe('Theme Studio multi-version preview routing', () => {
  it('builds root nightly and v/<tag> frame URLs with studio embed and hash routes', () => {
    const root = new URL('https://nyanpasu.org/clash-nyanpasu/')

    expect(
      buildPreviewFrameUrl(
        root,
        { path: '.' },
        'windows',
        '/main/dashboard',
        true,
      ),
    ).toBe(
      'https://nyanpasu.org/clash-nyanpasu/?platform=windows&embed=studio#/main/dashboard',
    )

    expect(
      buildPreviewFrameUrl(
        root,
        { path: 'v/v2.0.2' },
        'macos',
        '/main/proxies',
        true,
      ),
    ).toBe(
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/?platform=macos&embed=studio#/main/proxies',
    )

    expect(
      buildPreviewFrameUrl(
        root,
        { path: 'v/v2.0.2' },
        'mobile',
        '/main/settings/nyanpasu/interface',
        false,
      ),
    ).toBe(
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/?platform=mobile#/main/settings/nyanpasu/interface',
    )
  })

  it('validates requested ?version= against retained versions and falls back to defaultVersion', () => {
    const versions = [{ id: 'nightly' }, { id: 'v2.0.3' }, { id: 'v2.0.2' }]

    expect(selectActiveVersionId('v2.0.2', versions, 'nightly')).toBe('v2.0.2')
    expect(selectActiveVersionId('v1.9.0-pruned', versions, 'nightly')).toBe(
      'nightly',
    )
    expect(selectActiveVersionId(null, versions, 'nightly')).toBe('nightly')
  })
})
