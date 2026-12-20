import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { resolveConfig } from 'prettier'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

const APP_ROOT = path.join(WORKSPACE_ROOT, 'openwrt', 'luci-app-nyanpasu')
const DOCUMENT_MODULE_DIR = path.join(APP_ROOT, 'root', 'usr', 'share', 'ucode')
const DOCUMENT_MODULE = path.join(
  DOCUMENT_MODULE_DIR,
  'luci',
  'nyanpasu_app.uc',
)
const CGI_SCRIPT = path.join(APP_ROOT, 'root', 'www', 'cgi-bin', 'nyanpasu-ui')
const DEFAULT_WEBUI_DIR = '/usr/share/nyanpasu/webui'

// docs/spec/2026-11-26-openwrt-luci-embedded/design.md section 2.1 + wasm-unsafe-eval for Shiki.
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"

// The ucode tests execute the real scripts. They need a `ucode` with the `fs`
// module on PATH (OpenWrt's package, or a source build) and are skipped without.
const HAS_UCODE =
  spawnSync(
    'ucode',
    ['-e', 'import { stat } from "fs"; print(stat("/").type)'],
    {
      encoding: 'utf8',
    },
  ).stdout === 'directory'
const ucodeTest = {
  skip: !HAS_UCODE && 'ucode with the fs module is not on PATH',
}

async function readJson(file: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
}

/** Script tags that carry code inline instead of loading it with `src`. */
function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes, body]) => !/\bsrc=/.test(attributes) || body.trim())
    .map(([tag]) => tag)
}

test('the app document template has no inline script and the build keeps the pieces that make it so', async () => {
  const template = await readFile(
    path.join(WORKSPACE_ROOT, 'frontend', 'nyanpasu', 'index.html'),
    'utf8',
  )
  // `injectScript` is empty outside development builds.
  const rendered = template.replace('<%- injectScript %>', '')
  assert.deepEqual(inlineScripts(rendered), [])
  assert.doesNotMatch(rendered, /matchMedia/)

  const viteConfig = await readFile(
    path.join(WORKSPACE_ROOT, 'frontend', 'nyanpasu', 'vite.config.ts'),
    'utf8',
  )
  assert.match(viteConfig, /base: '\/'/)
  assert.match(viteConfig, /renderBuiltUrl/)
  assert.doesNotMatch(viteConfig, /<base href=/)
  assert.match(viteConfig, /path\.join\(resolvedOutDir, 'index\.html'\)/)
})

test('inlineScripts flags inline code and accepts external module scripts', () => {
  assert.deepEqual(
    inlineScripts(
      '<script type="module" crossorigin src="./assets/a.js"></script>',
    ),
    [],
  )
  assert.equal(inlineScripts('<script>window.x = 1</script>').length, 1)
  assert.equal(
    inlineScripts('<script type="module">import "./a.js"</script>').length,
    1,
  )
})

// Set NYANPASU_WEBUI_DIST to a `NYANPASU_WEBUI_GZIP=only` build output to check
// what the build really emits (the unit tests above only see the sources).
test(
  'a gzip-only build keeps a rewritable index.html next to its .gz',
  {
    skip: !process.env.NYANPASU_WEBUI_DIST && 'NYANPASU_WEBUI_DIST is not set',
  },
  async () => {
    const dist = process.env.NYANPASU_WEBUI_DIST!
    const html = await readFile(path.join(dist, 'index.html'), 'utf8')
    const packed = await readFile(path.join(dist, 'index.html.gz'))
    assert.equal(gunzipSync(packed).toString('utf8'), html)
    assert.deepEqual(inlineScripts(html), [])
    assert.doesNotMatch(html, /<base\b/i)
    assert.match(html, /<script type="module" crossorigin src="\/assets\//)
  },
)

test('LuCI scripts keep their semicolons so the package-time jsmin pass cannot merge statements', async () => {
  const resources = path.join(APP_ROOT, 'htdocs', 'luci-static', 'resources')
  const files = [
    'nyanpasu/embed.js',
    'nyanpasu/rpc.js',
    'view/nyanpasu/access.js',
    'view/nyanpasu/network.js',
    'view/nyanpasu/overview.js',
    'view/nyanpasu/system.js',
  ].map((file) => path.join(resources, file))

  for (const file of files) {
    // Prettier would otherwise strip them again (`semi: false` at the root).
    assert.equal((await resolveConfig(file))?.semi, true, file)

    // luci.mk's jsmin drops the newline between adjacent string literals, so a
    // directive without `;` becomes `'use strict''require view'`.
    const directives = (await readFile(file, 'utf8'))
      .split('\n')
      .filter((line) => /^'(?:use strict|require [^']+)'/.test(line))
    assert.ok(directives.length > 0, file)
    for (const line of directives) {
      assert.match(line, /^'[^']+';$/, `${file}: ${line}`)
    }
  }
})

test('every translatable LuCI string has a Simplified Chinese translation', async () => {
  const resources = path.join(APP_ROOT, 'htdocs', 'luci-static', 'resources')
  const files = [
    'nyanpasu/embed.js',
    'nyanpasu/rpc.js',
    'view/nyanpasu/access.js',
    'view/nyanpasu/network.js',
    'view/nyanpasu/overview.js',
    'view/nyanpasu/system.js',
  ]
  const unescape = (text: string) => text.replace(/\\(.)/g, '$1')

  const po = await readFile(
    path.join(APP_ROOT, 'po', 'zh_Hans', 'nyanpasu.po'),
    'utf8',
  )
  const translated = new Set(
    [...po.matchAll(/^msgid "(.+)"\nmsgstr "(.+)"$/gm)].map(([, id]) =>
      unescape(id),
    ),
  )

  const missing: string[] = []
  for (const file of files) {
    const source = await readFile(path.join(resources, file), 'utf8')
    for (const [, single, double] of source.matchAll(
      /(?<![\w.])_\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g,
    )) {
      const id = unescape(single ?? double)
      if (!translated.has(id)) missing.push(`${file}: ${id}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('the LuCI app registers one ACL-gated function node and the write-only RPC methods', async () => {
  const menu = (await readJson(
    path.join(APP_ROOT, 'root/usr/share/luci/menu.d/luci-app-nyanpasu.json'),
  )) as Record<string, Record<string, unknown>>
  assert.deepEqual(menu['admin/services/nyanpasu/app'], {
    action: {
      type: 'function',
      module: 'luci.nyanpasu_app',
      function: 'serve_document',
    },
    depends: { acl: ['luci-app-nyanpasu'] },
  })
  assert.equal(Object.keys(menu).filter((node) => node.includes('*')).length, 0)

  const acl = (await readJson(
    path.join(APP_ROOT, 'root/usr/share/rpcd/acl.d/luci-app-nyanpasu.json'),
  )) as Record<
    string,
    Record<'read' | 'write', { ubus: { nyanpasu: string[] } }>
  >
  const { read, write } = acl['luci-app-nyanpasu']
  assert.deepEqual(read.ubus.nyanpasu, [
    'service_status',
    'core_status',
    'remote_status',
    'tls_info',
    'net_diagnostics',
    'list_local_networks',
  ])
  for (const method of [
    'rpc_call',
    'rpc_chunk_begin',
    'rpc_chunk_append',
    'rpc_chunk_commit',
    'rpc_response_read',
  ]) {
    assert.ok(write.ubus.nyanpasu.includes(method), `write has ${method}`)
    assert.ok(!read.ubus.nyanpasu.includes(method), `read lacks ${method}`)
  }
})

test('the package declares the web UI dependency and a default-off plaintext switch', async () => {
  const makefile = await readFile(path.join(APP_ROOT, 'Makefile'), 'utf8')
  assert.match(
    makefile,
    /^LUCI_DEPENDS:=\+nyanpasu \+luci-base \+nyanpasu-webui$/m,
  )
  const config = await readFile(
    path.join(WORKSPACE_ROOT, 'openwrt/nyanpasu/files/nyanpasu.config'),
    'utf8',
  )
  assert.match(config, /^\toption allow_insecure_http_embed '0'$/m)
})

test('the document endpoint source keeps the CSP, header and rewrite contract', async () => {
  const source = await readFile(DOCUMENT_MODULE, 'utf8')
  assert.ok(source.includes(`"${EXPECTED_CSP}"`), 'CSP matches the spec')
  for (const header of [
    "'Cache-Control', 'no-store'",
    "'X-Content-Type-Options', 'nosniff'",
    "'X-Frame-Options', 'SAMEORIGIN'",
    "'Content-Type', 'text/html; charset=utf-8'",
  ]) {
    assert.ok(source.includes(header), header)
  }
  // The dispatcher loads function actions with `require()`, which rejects `export`.
  assert.doesNotMatch(source, /^export /m)
  assert.match(source, /return \{ serve_document, rewrite_document \};/)
})

test('the asset CGI source stays off ubus and serves scripts as JavaScript', async () => {
  const source = await readFile(CGI_SCRIPT, 'utf8')
  assert.ok(source.startsWith('#!/usr/bin/ucode\n'))
  assert.doesNotMatch(source, /from 'ubus'|require\('ubus'\)|luci\.dispatcher/)
  assert.ok(
    source.includes(`const DEFAULT_WEBUI_DIR = '${DEFAULT_WEBUI_DIR}';`),
  )
  for (const extension of ['.js', '.mjs']) {
    assert.ok(
      source.includes(`'${extension}': 'text/javascript; charset=utf-8'`),
      extension,
    )
  }
  assert.ok(
    source.includes("'Cache-Control': 'public, max-age=31536000, immutable'"),
  )
})

const DOCUMENT_HARNESS = `
import { readfile } from 'fs';

const scenario = json(readfile(ARGV[0]));
const mod = require('luci.nyanpasu_app');
const sent = { status: null, headers: {}, ubus: null };

const scope = {
	http: {
		status: (code, message) => { sent.status = code; },
		header: (name, value) => { sent.headers[lc(name)] = value; },
		getenv: (name) => scenario.env?.[name]
	},
	ctx: { authsession: scenario.sid },
	dispatched: { readonly: scenario.readonly ?? false },
	ubus: { call: (object, method, args) => { sent.ubus = { object, method, args }; return scenario.access; } },
	uci: { get: (config, section, option) => scenario.uci?.[option] }
};

const body = render(() => call(mod.serve_document, mod, scope));

print(sprintf('%.J', { sent, body }));
`

type DocumentScenario = {
  sid?: string
  readonly?: boolean
  access?: { access: boolean }
  env?: Record<string, string>
  uci?: Record<string, string>
}

type DocumentResult = {
  sent: {
    status: number
    headers: Record<string, string>
    ubus: {
      object: string
      method: string
      args: Record<string, string>
    } | null
  }
  body: string
}

async function withTemporaryDirectory<T>(
  run: (directory: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), 'nyanpasu-luci-'))
  try {
    return await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Runs `serve_document` the way LuCI's dispatcher calls it: `call(fn, mod, env)`. */
async function serveDocument(
  directory: string,
  scenario: DocumentScenario,
  document?: string,
): Promise<DocumentResult> {
  const webui = path.join(directory, 'webui')
  await mkdir(webui, { recursive: true })
  if (document !== undefined) {
    await writeFile(path.join(webui, 'index.html'), document)
  }
  const scenarioFile = path.join(directory, 'scenario.json')
  await writeFile(
    scenarioFile,
    JSON.stringify({
      sid: 'session-id',
      access: { access: true },
      ...scenario,
      uci: { webui_dir: webui, ...scenario.uci },
    }),
  )
  const harness = path.join(directory, 'harness.uc')
  await writeFile(harness, DOCUMENT_HARNESS)
  const result = spawnSync(
    'ucode',
    ['-L', path.join(DOCUMENT_MODULE_DIR, '*.uc'), harness, scenarioFile],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout) as DocumentResult
}

const BUILT_DOCUMENT =
  '<!doctype html><html><head><base href="/"/><script type="module" crossorigin src="./assets/polyfills-A.js"></script>' +
  '<link rel="icon" href="./assets/image/logo.ico"><link rel="modulepreload" crossorigin href="./assets/a-B.js">' +
  '<link rel="stylesheet" crossorigin href="./assets/index-C.css"></head><body><div id="root"></div></body></html>'

test(
  'the document endpoint serves the rewritten document with the strict headers',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const { sent, body } = await serveDocument(
        directory,
        { env: { HTTPS: 'on' } },
        BUILT_DOCUMENT,
      )
      assert.equal(sent.status, 200)
      assert.deepEqual(sent.headers, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
        'content-security-policy': EXPECTED_CSP,
      })
      // The session is checked for the write-only RPC method, by session id.
      assert.deepEqual(sent.ubus, {
        object: 'session',
        method: 'access',
        args: {
          ubus_rpc_session: 'session-id',
          scope: 'ubus',
          object: 'nyanpasu',
          function: 'rpc_call',
        },
      })
      // `<base>` would redirect in-document SVG `url(#id)` references.
      assert.doesNotMatch(body, /<base\b/i)
      assert.doesNotMatch(body, /(?:src|href)="\.\//)
      assert.match(
        body,
        /<script type="module" crossorigin src="\/cgi-bin\/nyanpasu-ui\/assets\/polyfills-A\.js"><\/script>/,
      )
      assert.match(body, /href="\/cgi-bin\/nyanpasu-ui\/assets\/index-C\.css"/)
      assert.match(
        body,
        /href="\/cgi-bin\/nyanpasu-ui\/assets\/image\/logo\.ico"/,
      )
      assert.deepEqual(inlineScripts(body), [])
    })
  },
)

test(
  'the document endpoint strips base tags however they are written',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      for (const base of [
        '<base href="/">',
        '<BASE  href="/"   />',
        "<base href='/'/>",
      ]) {
        const { body } = await serveDocument(
          directory,
          { env: { HTTPS: 'on' } },
          `<head>${base}</head>`,
        )
        assert.doesNotMatch(body, /<base/i, base)
      }
    })
  },
)

test(
  'the document endpoint fails closed without write access',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const denied: [string, DocumentScenario][] = [
        ['rpcd denies rpc_call', { access: { access: false } }],
        ['LuCI marks the node read-only', { readonly: true }],
        ['there is no session id', { sid: '' }],
      ]
      for (const [name, scenario] of denied) {
        const { sent, body } = await serveDocument(
          directory,
          { env: { HTTPS: 'on' }, ...scenario },
          BUILT_DOCUMENT,
        )
        assert.equal(sent.status, 403, name)
        assert.doesNotMatch(body, /<html/, name)
      }
    })
  },
)

test(
  'the document endpoint refuses plain HTTP unless the UCI switch is on',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const refused = await serveDocument(directory, {}, BUILT_DOCUMENT)
      assert.equal(refused.sent.status, 403)
      assert.match(refused.body, /allow_insecure_http_embed/)

      const flagOff = await serveDocument(
        directory,
        { uci: { allow_insecure_http_embed: '0' } },
        BUILT_DOCUMENT,
      )
      assert.equal(flagOff.sent.status, 403)

      const allowed = await serveDocument(
        directory,
        { uci: { allow_insecure_http_embed: '1' } },
        BUILT_DOCUMENT,
      )
      assert.equal(allowed.sent.status, 200)

      const https = await serveDocument(
        directory,
        { env: { HTTPS: 'ON' } },
        BUILT_DOCUMENT,
      )
      assert.equal(https.sent.status, 200)
    })
  },
)

test(
  'the document endpoint answers 503 when the web UI is not installed',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const { sent } = await serveDocument(directory, { env: { HTTPS: 'on' } })
      assert.equal(sent.status, 503)
    })
  },
)

type CgiResponse = {
  status: number
  headers: Record<string, string>
  body: Buffer
}

/** Runs the asset CGI against `webroot`, with CGI variables from `variables`. */
async function runCgi(
  directory: string,
  webroot: string,
  variables: Record<string, string>,
): Promise<CgiResponse> {
  const source = await readFile(CGI_SCRIPT, 'utf8')
  const constant = `const DEFAULT_WEBUI_DIR = '${DEFAULT_WEBUI_DIR}';`
  assert.ok(source.includes(constant))
  const script = path.join(directory, 'nyanpasu-ui.uc')
  await writeFile(
    script,
    source.replace(constant, `const DEFAULT_WEBUI_DIR = '${webroot}';`),
  )
  const result = spawnSync('ucode', [script], {
    env: { PATH: process.env.PATH ?? '', REQUEST_METHOD: 'GET', ...variables },
  })
  assert.equal(result.status, 0, result.stderr.toString())
  const output = result.stdout
  const split = output.indexOf('\r\n\r\n')
  assert.ok(split > 0, 'a CGI response has a header block')
  const [statusLine, ...lines] = output
    .subarray(0, split)
    .toString()
    .split('\r\n')
  return {
    status: Number(/^Status: (\d+)/.exec(statusLine)![1]),
    headers: Object.fromEntries(
      lines.map((line) => {
        const colon = line.indexOf(':')
        return [line.slice(0, colon), line.slice(colon + 2)]
      }),
    ),
    body: output.subarray(split + 4),
  }
}

async function withWebroot<T>(
  run: (directory: string, webroot: string) => Promise<T>,
): Promise<T> {
  return withTemporaryDirectory(async (directory) => {
    const webroot = path.join(directory, 'webui')
    await mkdir(path.join(webroot, 'assets'), { recursive: true })
    await writeFile(path.join(webroot, 'index.html'), '<html></html>')
    await writeFile(
      path.join(webroot, 'index.html.gz'),
      gzipSync('<html></html>'),
    )
    const script = 'export const answer = 42\n'
    await writeFile(path.join(webroot, 'assets', 'app.js'), script)
    await writeFile(path.join(webroot, 'assets', 'app.js.gz'), gzipSync(script))
    await writeFile(
      path.join(webroot, 'assets', 'worker.mjs.gz'),
      gzipSync('self.onmessage = () => {}\n'),
    )
    await writeFile(path.join(webroot, 'assets', 'plain.css'), 'a{}\n')
    await writeFile(path.join(webroot, 'assets', 'logo.png'), 'png')
    await writeFile(path.join(directory, 'secret.js'), 'secret')
    await symlink(
      path.join(directory, 'secret.js'),
      path.join(webroot, 'assets', 'escape.js'),
    )
    return run(directory, webroot)
  })
}

test(
  'the asset CGI serves the precompressed file with immutable caching',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      const response = await runCgi(directory, webroot, {
        PATH_INFO: '/assets/app.js',
        HTTP_ACCEPT_ENCODING: 'br, gzip;q=0.8',
      })
      assert.equal(response.status, 200)
      assert.equal(
        response.headers['Content-Type'],
        'text/javascript; charset=utf-8',
      )
      assert.equal(response.headers['Content-Encoding'], 'gzip')
      assert.equal(response.headers.Vary, 'Accept-Encoding')
      assert.equal(
        response.headers['Cache-Control'],
        'public, max-age=31536000, immutable',
      )
      assert.equal(response.headers['X-Content-Type-Options'], 'nosniff')
      assert.equal(
        response.headers['Content-Length'],
        String(response.body.length),
      )
      assert.equal(
        gunzipSync(response.body).toString(),
        'export const answer = 42\n',
      )
    })
  },
)

test(
  'the asset CGI serves the plain file to clients without gzip',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      for (const encoding of [undefined, 'identity', 'gzip;q=0']) {
        const response = await runCgi(directory, webroot, {
          PATH_INFO: '/assets/app.js',
          ...(encoding ? { HTTP_ACCEPT_ENCODING: encoding } : {}),
        })
        assert.equal(response.status, 200, String(encoding))
        assert.equal(response.headers['Content-Encoding'], undefined)
        assert.equal(response.headers.Vary, 'Accept-Encoding')
        assert.equal(response.body.toString(), 'export const answer = 42\n')
      }
      const plain = await runCgi(directory, webroot, {
        PATH_INFO: '/assets/plain.css',
        HTTP_ACCEPT_ENCODING: 'gzip',
      })
      assert.equal(plain.headers['Content-Type'], 'text/css; charset=utf-8')
      assert.equal(plain.headers['Content-Encoding'], undefined)
    })
  },
)

test(
  'the asset CGI answers 406 when only a gzip copy exists and gzip is refused',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      const refused = await runCgi(directory, webroot, {
        PATH_INFO: '/assets/worker.mjs',
        HTTP_ACCEPT_ENCODING: 'identity',
      })
      assert.equal(refused.status, 406)
      const accepted = await runCgi(directory, webroot, {
        PATH_INFO: '/assets/worker.mjs',
        HTTP_ACCEPT_ENCODING: 'gzip',
      })
      assert.equal(accepted.status, 200)
      // A module worker under `nosniff` is refused unless it is a JavaScript type.
      assert.equal(
        accepted.headers['Content-Type'],
        'text/javascript; charset=utf-8',
      )
    })
  },
)

test(
  'the asset CGI sets types for the other asset kinds and a fallback',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      await writeFile(path.join(webroot, 'assets', 'blob.xyz'), 'x')
      for (const [file, type] of [
        ['logo.png', 'image/png'],
        ['blob.xyz', 'application/octet-stream'],
      ]) {
        const response = await runCgi(directory, webroot, {
          PATH_INFO: `/assets/${file}`,
        })
        assert.equal(response.headers['Content-Type'], type, file)
      }
    })
  },
)

test(
  'the asset CGI honours If-None-Match with a stable ETag',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      const variables = {
        PATH_INFO: '/assets/app.js',
        HTTP_ACCEPT_ENCODING: 'gzip',
      }
      const first = await runCgi(directory, webroot, variables)
      const etag = first.headers.ETag
      assert.match(etag, /^"[0-9a-f]+-[0-9a-f]+-[0-9a-f]+"$/)
      assert.equal(
        (await runCgi(directory, webroot, variables)).headers.ETag,
        etag,
      )

      const revalidated = await runCgi(directory, webroot, {
        ...variables,
        HTTP_IF_NONE_MATCH: `W/"other", ${etag}`,
      })
      assert.equal(revalidated.status, 304)
      assert.equal(revalidated.body.length, 0)
      assert.equal(
        revalidated.headers['Cache-Control'],
        'public, max-age=31536000, immutable',
      )

      const changed = await runCgi(directory, webroot, {
        ...variables,
        HTTP_IF_NONE_MATCH: '"other"',
      })
      assert.equal(changed.status, 200)
    })
  },
)

test(
  'the asset CGI answers HEAD without a body and rejects other methods',
  ucodeTest,
  async () => {
    await withWebroot(async (directory, webroot) => {
      const head = await runCgi(directory, webroot, {
        REQUEST_METHOD: 'HEAD',
        PATH_INFO: '/assets/app.js',
        HTTP_ACCEPT_ENCODING: 'gzip',
      })
      assert.equal(head.status, 200)
      assert.equal(head.body.length, 0)
      assert.ok(Number(head.headers['Content-Length']) > 0)

      for (const method of ['POST', 'PUT', 'DELETE']) {
        const response = await runCgi(directory, webroot, {
          REQUEST_METHOD: method,
          PATH_INFO: '/assets/app.js',
        })
        assert.equal(response.status, 405, method)
        assert.equal(response.headers.Allow, 'GET, HEAD')
      }
    })
  },
)

test('the asset CGI confines requests to the web root', ucodeTest, async () => {
  await withWebroot(async (directory, webroot) => {
    const rejected: [string, number][] = [
      ['/assets/../index.html', 400],
      ['/../secret.js', 400],
      ['/assets/%2e%2e/secret.js', 400],
      ['/assets//app.js', 400],
      ['/assets/.hidden', 400],
      ['assets/app.js', 400],
      ['/assets/a b.js', 400],
      ['', 400],
      // The document is served by the ACL-gated LuCI endpoint only.
      ['/index.html', 404],
      ['/index.html.gz', 404],
      ['/assets/app.js.gz', 404],
      // A symlink pointing out of the root resolves outside it.
      ['/assets/escape.js', 404],
      ['/assets/missing.js', 404],
      ['/assets', 404],
    ]
    for (const [pathInfo, status] of rejected) {
      const response = await runCgi(directory, webroot, {
        PATH_INFO: pathInfo,
        HTTP_ACCEPT_ENCODING: 'gzip',
      })
      assert.equal(response.status, status, pathInfo)
      assert.equal(response.headers['Cache-Control'], 'no-store', pathInfo)
    }
  })
})

test(
  'the asset CGI answers 503 when the web root is missing',
  ucodeTest,
  async () => {
    await withTemporaryDirectory(async (directory) => {
      const response = await runCgi(directory, path.join(directory, 'absent'), {
        PATH_INFO: '/assets/app.js',
      })
      assert.equal(response.status, 503)
    })
  },
)
