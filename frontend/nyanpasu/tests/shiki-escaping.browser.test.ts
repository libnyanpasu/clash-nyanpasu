import { expect, test } from 'vitest'
import {
  highlightJson,
  highlightMarkdownCode,
  highlightShell,
} from '@/utils/shiki'

// Every `dangerouslySetInnerHTML` in the app receives this output, so hostile
// log lines, changelog code blocks, service fields and prompts must come back as text.
const PAYLOADS = [
  '<img src=x onerror=alert(1)>',
  '</pre></div><script>alert(1)</script>',
  '"><svg onload=alert(1)>',
  "'; </code><iframe src=javascript:alert(1)></iframe>",
]

/** Parses the output as a document and returns every element it created. */
function elementNames(html: string): string[] {
  const template = document.createElement('template')
  template.innerHTML = html
  return Array.from(
    template.content.querySelectorAll('*'),
    (element) => element.localName,
  )
}

const ALLOWED = new Set(['pre', 'code', 'span'])

test.for(PAYLOADS)('JSON highlighting escapes %s', async (payload) => {
  const html = await highlightJson(JSON.stringify({ message: payload }))

  expect(elementNames(html!).every((name) => ALLOWED.has(name))).toBe(true)
  expect(html).not.toMatch(/<(img|script|svg|iframe)/i)
})

test.for(PAYLOADS)('shell highlighting escapes %s', async (payload) => {
  const html = await highlightShell(`echo ${payload}`)

  expect(html).not.toMatch(/<(img|script|svg|iframe)/i)
  expect([...elementNames(html!)].every((name) => ALLOWED.has(name))).toBe(true)
})

test.for(PAYLOADS)('Markdown code escapes %s', async (payload) => {
  const html = await highlightMarkdownCode(payload, 'yaml')

  expect(html).not.toMatch(/<(img|script|svg|iframe)/i)
  expect([...elementNames(html!)].every((name) => ALLOWED.has(name))).toBe(true)
})

test('an untrusted code fence language never reaches the highlighter', async () => {
  await expect(
    highlightMarkdownCode('x', '"><script>alert(1)</script>'),
  ).resolves.toBeNull()
  await expect(highlightMarkdownCode('x', '__proto__')).resolves.toBeNull()
})
