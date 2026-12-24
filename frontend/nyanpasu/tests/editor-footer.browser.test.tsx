import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import ActionButton from '../src/pages/(editor)/editor/_modules/action-button'
import { EditorFooter } from '../src/pages/(editor)/editor/_modules/footer'
import { EditorStatus } from '../src/pages/(editor)/editor/_modules/status'

const renderFooter = (width: number) =>
  render(
    <div style={{ width }}>
      <EditorFooter status={<EditorStatus editor={null} markers={[]} />}>
        <ActionButton>Clear</ActionButton>
        <ActionButton>Cancel</ActionButton>
        <ActionButton className="px-5" variant="flat">
          Apply
        </ActionButton>
        <ActionButton className="px-5" variant="flat">
          Save
        </ActionButton>
      </EditorFooter>
    </div>,
  )

const tops = (container: HTMLElement) =>
  new Set(
    [...container.querySelectorAll('button')].map((button) =>
      Math.round(button.getBoundingClientRect().top),
    ),
  )

test('a narrow footer drops the cursor position to keep one row', async () => {
  const screen = await renderFooter(400)

  await expect
    .element(screen.getByText('Save', { exact: true }))
    .toBeInTheDocument()
  expect(
    screen.container.querySelector('[data-slot="editor-status-position"]'),
  ).not.toBeVisible()
  expect(tops(screen.container).size).toBe(1)
})

test('a footer too narrow for one row wraps the actions together', async () => {
  const screen = await renderFooter(280)

  await expect
    .element(screen.getByText('Save', { exact: true }))
    .toBeInTheDocument()
  const actions = screen.container.querySelector<HTMLElement>(
    '[data-slot="editor-footer-buttons"]',
  )!
  expect(tops(actions).size).toBe(1)
})
