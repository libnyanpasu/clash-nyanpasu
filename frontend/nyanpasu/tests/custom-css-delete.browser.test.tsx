import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import CustomCssItems from '../src/pages/(main)/main/settings/nyanpasu/interface/custom-css/_modules/custom-css-items'

const customCss = vi.hoisted(() => ({
  state: {
    items: [
      { id: 'written', name: 'Frosted navbar', source: 'a{}', enabled: true },
      { id: 'blank', name: 'Blank', source: '', enabled: false },
    ],
  },
  remove: vi.fn(async () => undefined),
}))
vi.mock('@/hooks/use-custom-css', () => ({
  default: () => customCss,
  reportCustomCssError: vi.fn(),
}))

async function chooseDelete(
  name: string,
  onTestFinished: TestContext['onTestFinished'],
) {
  customCss.remove.mockClear()
  const view = await render(<CustomCssItems />)
  onTestFinished(() => view.unmount())

  await page
    .getByRole('button', {
      name: m.settings_user_interface_custom_css_row_actions({ name }),
    })
    .click()
  await page
    .getByRole('menuitem', {
      name: m.settings_user_interface_custom_css_delete(),
    })
    .click()
}

const dialog = () => page.getByRole('alertdialog')

test('asks before deleting an item that holds CSS', async ({
  onTestFinished,
}) => {
  await chooseDelete('Frosted navbar', onTestFinished)

  await expect
    .element(
      dialog().getByText(
        m.settings_user_interface_custom_css_delete_title({
          name: 'Frosted navbar',
        }),
      ),
    )
    .toBeVisible()
  await dialog().getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(dialog()).not.toBeInTheDocument()
  expect(customCss.remove).not.toHaveBeenCalled()
})

test('deletes the item once confirmed', async ({ onTestFinished }) => {
  await chooseDelete('Frosted navbar', onTestFinished)

  await dialog()
    .getByRole('button', {
      name: m.settings_user_interface_custom_css_delete(),
    })
    .click()

  await expect.poll(() => customCss.remove.mock.calls).toEqual([['written']])
})

test('deletes an empty item without asking', async ({ onTestFinished }) => {
  await chooseDelete('Blank', onTestFinished)

  await expect.poll(() => customCss.remove.mock.calls).toEqual([['blank']])
  expect(dialog().elements()).toHaveLength(0)
})
