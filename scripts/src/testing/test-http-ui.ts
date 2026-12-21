import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const entry = process.argv[2]
assert.ok(
  entry,
  'Usage: pnpm run ops test http-ui <launch URL of a running HTTP server>',
)
const url = new URL(entry).origin
assert.ok(url, 'Pass the launch URL of a running HTTP server')
const browser = await chromium.launch({ headless: true })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  for (const path of [
    '/bridge/rpc',
    '/bridge/events',
    '/bridge/connection-details',
  ]) {
    const response = await fetch(`${url}${path}`)
    assert.equal(response.status, 401)
    await response.body?.cancel()
  }
  await page.goto(entry, { waitUntil: 'domcontentloaded' })
  await page.waitForURL(`${url}/main/dashboard`, { timeout: 30000 })
  assert.ok(!page.url().includes('access_token'))
  await page.goto(`${url}/main/settings/debug`, {
    waitUntil: 'domcontentloaded',
  })
  const advanced = page
    .locator('[data-slot="allow-lan-switch-container"]')
    .filter({ hasText: 'Advance Tools' })
    .getByRole('switch')
  await advanced.waitFor({ timeout: 30000 })
  if (!(await advanced.isChecked())) await advanced.click()
  const card = page.locator('[data-slot="http-server-container"]')
  const toggle = card.getByRole('switch')
  await toggle.waitFor({ timeout: 30000 })
  assert.equal(await toggle.isDisabled(), true)
  assert.equal(await toggle.isChecked(), true)
  // The page shows where the server listens and never the credential.
  const listening = await card
    .locator('[data-slot="http-server-listening"]')
    .textContent()
  assert.ok(listening?.includes(`${url}/`), listening ?? 'no listening text')
  assert.ok(!listening?.includes('access_token'))
  const result = await page.evaluate(async () => {
    const call = async (
      method: string,
      params: Record<string, unknown> = {},
    ) => {
      const response = await fetch('/bridge/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, params }),
      })
      return {
        status: response.status,
        data: (await response.json()) as any,
      }
    }
    await call('set_storage_item', { key: 'http-ui-test', value: 'browser' })
    const storage = await call('get_storage_item', { key: 'http-ui-test' })
    const files = await call('list_log_files', { source: 'app' })
    const error = await call('list_log_files', { source: 'service' })
    const domainError = await call('read_profile_file', { uid: 'missing' })
    const unsupported = await call('url_delay_test', {
      url: 'http://127.0.0.1/',
    })
    await call('remove_storage_item', { key: 'http-ui-test' })
    return { storage, files, error, domainError, unsupported }
  })
  assert.equal(result.unsupported.status, 501)
  assert.equal(result.unsupported.data.kind, 'unsupported')
  assert.equal(result.storage.status, 200)
  assert.equal(result.storage.data.value, 'browser')
  assert.equal(typeof result.storage.data.revision, 'number')
  assert.equal(result.files.status, 200)
  assert.ok(Array.isArray(result.files.data))
  assert.equal(result.error.data.domain_error, 'unsupported')
  assert.equal(result.domainError.data.domain_error.kind.domain, 'profiles')
  assert.equal(typeof result.domainError.data.domain_error.detail, 'string')
  if (process.env.NYANPASU_HTTP_FRONTEND_EVENT_FIXTURE === '1') {
    // The debug page's test buttons; the page batches them into
    // report_frontend_events.
    const expected = [
      'console warning',
      'console error',
      'uncaught error',
      'unhandled rejection',
    ]
    const seen = new Set<string>()
    const reported = new Promise<void>((resolve, reject) => {
      page.on('response', (response) => {
        const body = response.request().postData() ?? ''
        if (
          !response.url().endsWith('/bridge/rpc') ||
          !body.includes('report_frontend_events')
        )
          return
        if (response.status() !== 200) {
          reject(new Error(`report_frontend_events: ${response.status()}`))
        }
        for (const name of expected) {
          if (body.includes(`error reporting test: ${name}`)) seen.add(name)
        }
        if (seen.size === expected.length) resolve()
      })
    })
    for (const name of [
      'console.warn',
      'console.error',
      'Uncaught Error',
      'Unhandled Rejection',
    ]) {
      await page.getByRole('button', { name, exact: true }).click()
    }
    await reported
  }
  if (process.env.NYANPASU_HTTP_CORE_LOG_FIXTURE === '1') {
    const call = async (
      method: string,
      params: Record<string, unknown> = {},
    ) => {
      const response = await page.evaluate(
        async ({ method, params }) => {
          const response = await fetch('/bridge/rpc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ method, params }),
          })
          return {
            status: response.status,
            data: (await response.json()) as any,
          }
        },
        { method, params },
      )
      assert.equal(response.status, 200)
      return response.data
    }
    const initial = await call('get_core_log_status')
    const query = {
      direction: 'latest',
      cursor: null,
      level: 'debug',
      keyword: 'core-http-fixture',
      limit: 200,
    }
    const preview = await call('query_core_logs', { query })
    assert.equal(preview.rows.length, 200)
    const last = preview.rows.at(-1)
    assert.equal(last.truncated, true)
    const detail = await call('get_core_log', { cursor: last.id })
    assert.ok(detail.payload.endsWith('complete-tail'))
    await page.goto(`${url}/main/logs`, { waitUntil: 'domcontentloaded' })
    const viewer = page.locator('[data-slot="core-logs-viewer"]')
    await viewer
      .getByText(/core-http-fixture/)
      .first()
      .waitFor()
    await viewer
      .getByRole('button', { name: 'View JSON', exact: true })
      .last()
      .click()
    await page
      .getByRole('region')
      .filter({ hasText: 'complete-tail' })
      .waitFor()
    const other = await context.newPage()
    await other.goto(`${url}/main/logs`, { waitUntil: 'domcontentloaded' })
    await other
      .locator('[data-slot="core-logs-viewer"]')
      .getByText(/core-http-fixture/)
      .first()
      .waitFor()
    await page
      .getByRole('button', {
        name: 'Clear saved Core log history',
        exact: true,
      })
      .click()
    await other.getByText('No logs recorded', { exact: true }).waitFor()
    const cleared = await call('get_core_log_status')
    assert.notEqual(cleared.generation, initial.generation)
    assert.equal(cleared.head, null)
    await other.close()
  }
  assert.deepEqual(
    // The debug page's error reporting buttons throw on purpose.
    errors.filter((error) => !error.includes('error reporting test')),
    [],
    'Browser page must not call unavailable Tauri APIs',
  )
  console.log('Browser debug page and real HTTP RPC passed')
} finally {
  await browser.close()
}
