import { beforeEach, expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import WebUI from '../src/pages/(main)/main/settings/clash/control/_modules/web-ui'

const backend = vi.hoisted(() => ({
  list: [] as string[],
  upsert: vi.fn(async (_list: string[]) => undefined),
}))

vi.mock('@nyanpasu/query', () => ({
  useClashInfo: () => ({ data: { server: '127.0.0.1:9090' } }),
  useClashSystemSetting: () => ({
    value: backend.list,
    upsert: backend.upsert,
  }),
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('../src/pages/(main)/main/settings/_modules/open-external', () => ({
  openExternal: vi.fn(),
}))

beforeEach(() => {
  backend.list = ['https://one.example/', 'https://two.example/']
  backend.upsert.mockClear()
})

async function openDialog(
  onTestFinished: TestContext['onTestFinished'],
  trigger: 'add' | 'edit-second',
) {
  const view = await render(<WebUI />)
  onTestFinished(() => view.unmount())

  if (trigger === 'add') {
    await view
      .getByRole('button', { name: m.settings_web_ui_add_button() })
      .click()
  } else {
    // Open, edit, delete: the second button of the second entry's actions.
    const actions = view.container.querySelectorAll(
      '[data-slot="web-ui-item-actions"]',
    )
    ;(actions[1].querySelectorAll('button')[1] as HTMLButtonElement).click()
  }

  const dialog = view.getByRole('dialog')
  await expect.element(dialog).toBeVisible()

  return {
    dialog,
    input: dialog.getByRole('textbox'),
    save: dialog.getByRole('button', { name: m.common_save() }),
  }
}

test('editing an entry replaces it in place', async ({ onTestFinished }) => {
  const { input, save } = await openDialog(onTestFinished, 'edit-second')
  await expect.element(input).toHaveValue('https://two.example/')

  await input.fill('http://localhost:3000/ui')
  await save.click()

  await expect
    .poll(() => backend.upsert.mock.calls)
    .toEqual([[['https://one.example/', 'http://localhost:3000/ui']]])
})

test.for([
  'http://127.0.0.1:9090/ui',
  'http://192.168.1.1',
  'http://[::1]:9090/ui',
  'http://%host:%port/ui?secret=%secret',
  'https://yacd.example/?hostname=%host&port=%port&secret=%secret',
])('%s can be added', async (url, { onTestFinished }) => {
  const { input, save } = await openDialog(onTestFinished, 'add')

  await input.fill(url)
  await save.click()

  await expect
    .poll(() => backend.upsert.mock.calls[0]?.[0])
    .toEqual([...backend.list, url])
})

test.for(['ftp://example.com', 'localhost:9090', 'http://', ''])(
  '"%s" is refused with a readable message',
  async (url, { onTestFinished }) => {
    const { dialog, input, save } = await openDialog(onTestFinished, 'add')

    await input.fill(url)
    await save.click()

    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent(m.settings_web_ui_input_invalid())
    expect(backend.upsert).not.toHaveBeenCalled()
  },
)
