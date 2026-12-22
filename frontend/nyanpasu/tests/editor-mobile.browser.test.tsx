import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/services/monaco'
import * as monaco from 'monaco-editor'
import { afterEach, expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import { overwriteGetLocale } from '@/paraglide/runtime'
import ActionButton from '../src/pages/(editor)/editor/_modules/action-button'
import {
  EditorFooter,
  EditorFooterActions,
} from '../src/pages/(editor)/editor/_modules/footer'
import { EditorStatus } from '../src/pages/(editor)/editor/_modules/status'
import { replaceContent } from '../src/pages/(editor)/editor/_modules/utils'

afterEach(() => overwriteGetLocale(() => 'en'))

test.for(['en', 'zh-cn', 'ru'] as const)(
  'the %s footer buttons of a phone stay in one row',
  async (locale) => {
    await page.viewport(412, 915)
    overwriteGetLocale(() => locale)
    const view = await render(
      <EditorFooter>
        <EditorStatus editor={null} markers={[]} />

        <EditorFooterActions>
          <ActionButton>{m.common_reset()}</ActionButton>
          <ActionButton>{m.common_cancel()}</ActionButton>
          <ActionButton variant="flat">{m.common_apply()}</ActionButton>
          <ActionButton variant="flat">{m.common_save()}</ActionButton>
        </EditorFooterActions>
      </EditorFooter>,
    )

    const buttons = [
      ...view.container.querySelectorAll(
        '[data-slot="editor-footer-buttons"] button',
      ),
    ].map((button) => button.getBoundingClientRect())
    expect(new Set(buttons.map(({ top }) => top)).size).toBe(1)
    for (const { left, right } of buttons) {
      expect(left).toBeGreaterThanOrEqual(0)
      expect(right).toBeLessThanOrEqual(412)
    }
  },
)

test('replacing the content keeps a short view on the text', async ({
  onTestFinished,
}) => {
  const container = document.createElement('div')
  container.style.cssText = 'width: 400px; height: 300px'
  document.body.append(container)
  const editor = monaco.editor.create(container, {
    value: 'a: 1\nb: 2\nc: 3\n',
    language: 'yaml',
    scrollBeyondLastLine: false,
  })
  onTestFinished(() => {
    editor.dispose()
    container.remove()
  })
  editor.setPosition({ lineNumber: 4, column: 1 })

  replaceContent(editor, 'a: 0\nb: 0\nc: 0\n')

  expect(editor.getValue()).toBe('a: 0\nb: 0\nc: 0\n')
  expect(editor.getScrollTop()).toBe(0)
  expect(editor.getPosition()?.lineNumber).toBe(4)

  editor.trigger('test', 'undo', null)
  expect(editor.getValue()).toBe('a: 1\nb: 2\nc: 3\n')
})
