/**
 * LuCI login, menu, views, the gzip WebUI CGI and the HTTPS embed gate.
 */

import {
  curl,
  expect,
  getPath,
  parseJson,
  skipUnless,
  uciSet,
  waitFor,
  type E2eCheck,
  type E2eContext,
} from './helpers.ts'

const VIEWS = ['overview', 'network', 'access', 'system']
const APP_PATH = '/cgi-bin/luci/admin/services/nyanpasu/app'

async function luciLogin(
  ctx: E2eContext,
  jar: string,
  user: string,
  password: string,
  base = 'http://127.0.0.1',
): Promise<string> {
  const response = await curl(
    ctx,
    `-c ${jar} -d 'luci_username=${user}&luci_password=${password}' ${base}/cgi-bin/luci/`,
  )
  return String(response.status)
}

async function firstWebuiAsset(ctx: E2eContext): Promise<string> {
  const file = await ctx.container.sh(
    "ls /usr/share/nyanpasu/webui/assets | grep '\\.js\\.gz$' | head -1",
  )
  expect(file, 'no .js.gz asset under the WebUI directory')
  return file.replace(/\.gz$/, '')
}

export const LUCI_CHECKS: E2eCheck[] = [
  {
    name: 'luci.login',
    run: async (ctx) => {
      await waitFor(
        'uhttpd',
        async () => (await ctx.container.exec('pidof uhttpd')).code === 0,
      )
      const wrong = await curl(
        ctx,
        "-d 'luci_username=root&luci_password=wrong' http://127.0.0.1/cgi-bin/luci/",
      )
      expect(wrong.status === 403, `a wrong password returned ${wrong.status}`)
      const status = await luciLogin(ctx, '/tmp/e2e-root.jar', 'root', 'e2epw')
      expect(status === '302', `login returned ${status}`)
      const jar = await ctx.container.sh('cat /tmp/e2e-root.jar')
      expect(/sysauth/.test(jar), 'no sysauth cookie after login')
      await luciLogin(ctx, '/tmp/e2e-reader.jar', 'e2ereader', 'e2epw2')
      expect(
        /sysauth/.test(await ctx.container.sh('cat /tmp/e2e-reader.jar')),
        'reader login failed',
      )
    },
  },
  {
    name: 'luci.menu',
    run: async (ctx) => {
      const response = await curl(
        ctx,
        '-b /tmp/e2e-root.jar http://127.0.0.1/cgi-bin/luci/admin/menu',
      )
      expect(response.status === 200, `menu returned ${response.status}`)
      const menu = parseJson(response.body, 'luci menu')
      const children = getPath(
        menu,
        'children.admin.children.services.children.nyanpasu.children',
      )
      expect(
        children && typeof children === 'object',
        'no admin/services/nyanpasu entry in the menu',
      )
      const names = Object.keys(children as object)
      for (const view of VIEWS) {
        expect(
          names.includes(view),
          `menu lacks nyanpasu/${view} (has ${names.join(', ')})`,
        )
      }
      const anonymous = await curl(
        ctx,
        'http://127.0.0.1/cgi-bin/luci/admin/services/nyanpasu/overview',
      )
      expect(
        anonymous.status === 403,
        `anonymous overview returned ${anonymous.status}`,
      )
    },
  },
  {
    name: 'luci.view-js',
    run: async (ctx) => {
      for (const path of [
        ...VIEWS.map((view) => `view/nyanpasu/${view}.js`),
        'nyanpasu/rpc.js',
        'nyanpasu/embed.js',
      ]) {
        const response = await curl(
          ctx,
          `http://127.0.0.1/luci-static/resources/${path}`,
        )
        expect(response.status === 200, `${path} returned ${response.status}`)
        expect(
          response.body.length > 200,
          `${path} is ${response.body.length} bytes`,
        )
      }
    },
  },
  {
    name: 'luci.webui-cgi',
    run: async (ctx) => {
      let revalidationStatus = 0
      const asset = await firstWebuiAsset(ctx)
      const base = `http://127.0.0.1/cgi-bin/nyanpasu-ui/assets/${asset}`
      const gz = await curl(ctx, `-I -H 'Accept-Encoding: gzip' ${base}`)
      expect(gz.status === 200, `gzip asset returned ${gz.status}`)
      expect(
        gz.headers.get('content-encoding') === 'gzip',
        'missing Content-Encoding: gzip',
      )
      expect(
        /javascript/.test(gz.headers.get('content-type') ?? ''),
        `content-type ${gz.headers.get('content-type')}`,
      )
      expect(
        /immutable/.test(gz.headers.get('cache-control') ?? ''),
        `cache-control ${gz.headers.get('cache-control')}`,
      )
      expect(
        gz.headers.get('vary')?.toLowerCase().includes('accept-encoding') ===
          true,
        'no Vary',
      )
      const valid = await ctx.container.exec(
        `curl -s -H 'Accept-Encoding: gzip' ${base} | gunzip -t`,
      )
      expect(valid.code === 0, 'served body is not valid gzip')
      const etag = gz.headers.get('etag')
      expect(etag, 'no ETag')
      // uhttpd does not forward If-None-Match to CGIs, so revalidation cannot return 304 there;
      // `Cache-Control: immutable` makes browsers skip it. Record what happens.
      const revalidated = await curl(
        ctx,
        `-I -H 'Accept-Encoding: gzip' -H 'If-None-Match: ${etag}' ${base}`,
      )
      revalidationStatus = revalidated.status
      const plain = await curl(ctx, `-I ${base}`)
      expect(
        plain.status === 406,
        `a client without gzip got ${plain.status}, expected 406`,
      )
      for (const path of ['index.html', `assets/${asset}.gz`]) {
        const hidden = await curl(
          ctx,
          `-I -H 'Accept-Encoding: gzip' http://127.0.0.1/cgi-bin/nyanpasu-ui/${path}`,
        )
        expect(hidden.status === 404, `${path} returned ${hidden.status}`)
      }
      const post = await curl(ctx, `-X POST -I ${base}`)
      expect(post.status === 405, `POST returned ${post.status}`)
      return `If-None-Match revalidation returned ${revalidationStatus}`
    },
  },
  {
    name: 'luci.webui-traversal',
    run: async (ctx) => {
      const attacks = [
        '../../../etc/passwd',
        'assets/../../../../etc/passwd',
        '%2e%2e/%2e%2e/etc/passwd',
        'assets/%2e%2e%2f%2e%2e%2fetc/passwd',
        'assets//..//..//etc/passwd',
        '.hidden',
        'assets/.%2e/x',
        '%00',
        'assets/x.js%00.gz',
      ]
      for (const attack of attacks) {
        const response = await curl(
          ctx,
          `--path-as-is -H 'Accept-Encoding: gzip' 'http://127.0.0.1/cgi-bin/nyanpasu-ui/${attack}'`,
        )
        expect(
          [400, 403, 404].includes(response.status) &&
            !response.body.includes('root:'),
          `${attack} returned ${response.status}`,
        )
      }
      // A symlink out of the web root must not be followed.
      await ctx.container.sh(
        'ln -sf /etc/passwd /usr/share/nyanpasu/webui/e2e-link.txt',
      )
      try {
        const response = await curl(
          ctx,
          `http://127.0.0.1/cgi-bin/nyanpasu-ui/e2e-link.txt`,
        )
        expect(
          response.status !== 200 && !response.body.includes('root:'),
          `symlink escaped the web root: ${response.status}`,
        )
      } finally {
        await ctx.container.exec('rm -f /usr/share/nyanpasu/webui/e2e-link.txt')
      }
    },
  },
  {
    name: 'luci.embed-gate',
    run: async (ctx) => {
      const { container } = ctx
      await uciSet(ctx, { allow_insecure_http_embed: '0' })
      const blocked = await curl(
        ctx,
        `-b /tmp/e2e-root.jar http://127.0.0.1${APP_PATH}`,
      )
      expect(
        blocked.status === 403,
        `plain HTTP returned ${blocked.status}, expected 403`,
      )
      expect(
        /HTTPS/.test(blocked.body),
        `403 body does not mention HTTPS: ${blocked.body.slice(0, 120)}`,
      )
      const readOnly = await curl(
        ctx,
        `-b /tmp/e2e-reader.jar http://127.0.0.1${APP_PATH}`,
      )
      expect(
        readOnly.status === 403,
        `read-only session returned ${readOnly.status}`,
      )
      expect(
        /write access/.test(readOnly.body),
        `read-only 403 body: ${readOnly.body.slice(0, 120)}`,
      )
      const anonymous = await curl(ctx, `http://127.0.0.1${APP_PATH}`)
      expect(anonymous.status === 403, `anonymous returned ${anonymous.status}`)

      await uciSet(ctx, { allow_insecure_http_embed: '1' })
      const opted = await curl(
        ctx,
        `-b /tmp/e2e-root.jar http://127.0.0.1${APP_PATH}`,
      )
      expect(opted.status === 200, `opt-in HTTP returned ${opted.status}`)
      expect(
        /frame-ancestors 'self'/.test(
          opted.headers.get('content-security-policy') ?? '',
        ),
        'no CSP',
      )
      expect(
        opted.headers.get('x-frame-options') === 'SAMEORIGIN',
        'no X-Frame-Options',
      )
      expect(
        opted.body.includes('/cgi-bin/nyanpasu-ui/assets/'),
        'document assets are not rewritten to the CGI',
      )
      await uciSet(ctx, { allow_insecure_http_embed: '0' })

      // Some images (luci-ssl) already listen on :443; add a loopback listener otherwise.
      await container.sh(
        'netstat -ltn | grep -q ":443 " || { uci add_list uhttpd.main.listen_https=127.0.0.1:443; uci commit uhttpd; /etc/init.d/uhttpd restart; }',
      )
      const listening = await waitFor(
        'https listener',
        async () =>
          (await container.exec('netstat -ltn | grep -q ":443 "')).code === 0,
        { timeoutMs: 40_000 },
      ).then(
        () => true,
        () => false,
      )
      skipUnless(
        listening,
        'uhttpd did not start an HTTPS listener (no TLS support)',
      )
      await container.sh(
        "curl -sk -o /dev/null -c /tmp/e2e-root-https.jar -d 'luci_username=root&luci_password=e2epw' https://127.0.0.1/cgi-bin/luci/",
      )
      const secure = await curl(
        ctx,
        `-b /tmp/e2e-root-https.jar https://127.0.0.1${APP_PATH}`,
      )
      expect(secure.status === 200, `HTTPS returned ${secure.status}`)
      expect(
        /frame-ancestors 'self'/.test(
          secure.headers.get('content-security-policy') ?? '',
        ),
        'no CSP over HTTPS',
      )
      expect(
        secure.body.includes('<div id="root">'),
        'HTTPS document has no app root',
      )
    },
  },
]
