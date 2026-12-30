import { expect, test } from 'vitest'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Button } from '@nyanpasu/ui/button'
import { Dialog, DialogTrigger } from '@nyanpasu/ui/dialog'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { ScriptOptionsDialogContent } from '@/pages/(main)/main/profiles/_modules/script-options-dialog'
import { m } from '@/paraglide/messages'
import type {
  ProfileItem_Serialize,
  ScriptTransformOptionsSnapshot_Serialize,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { createTestRpc } from '../../query/tests/rpc-test-utils'
import { TestQueryProvider } from './query-provider'

const profile: ProfileItem_Serialize = {
  uid: 'script_opts',
  name: 'Group injector',
  type: 'transform',
  transform: {
    type: 'script',
    runtime: 'javascript',
    source: {
      type: 'local',
      binding: { type: 'managed', file: 'script_opts.js' },
    },
  },
}

// Enough fields after the required one to push it out of a 400x600 dialog.
const fillers = Array.from({ length: 8 }, (_, index) => `filler${index}`)

const snapshot: ScriptTransformOptionsSnapshot_Serialize = {
  manifest: {
    schema: {
      type: 'object',
      required: ['prefix'],
      properties: {
        prefix: { type: 'string', title: 'Prefix' },
        ...Object.fromEntries(
          fillers.map((key) => [key, { type: 'string', title: key }]),
        ),
      },
    },
  },
  saved_values: { prefix: 'hk-' },
  effective_values: { prefix: 'hk-' },
}

async function openDialog(onTestFinished: (fn: () => Promise<void>) => void) {
  await page.viewport(400, 600)

  const testRpc = createTestRpc({
    get_all_storage_items: () => [],
    get_script_transform_options: () => snapshot,
    set_script_transform_options: () => {
      throw new Error('rejected')
    },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider client={client} rpc={testRpc.rpc}>
      <TooltipProvider>
        <Dialog defaultOpen>
          <DialogTrigger asChild>
            <Button>Open</Button>
          </DialogTrigger>

          <ScriptOptionsDialogContent profile={profile} />
        </Dialog>
      </TooltipProvider>
    </TestQueryProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  return testRpc
}

const save = () => page.getByRole('button', { name: m.common_save() })
const input = (key: string) =>
  document.querySelector<HTMLInputElement>(`[data-schema-key="${key}"] input`)!

test('a failed save shows its reason without scrolling', async ({
  onTestFinished,
}) => {
  await openDialog(onTestFinished)

  await expect.poll(() => input('filler0')).not.toBeNull()
  await page.elementLocator(input('filler0')).fill('changed')
  await save().click()

  await expect
    .element(page.getByText(m.profile_script_options_save_failed()))
    .toBeInViewport()
  await expect.element(page.getByRole('dialog')).toBeVisible()
})

test('submitting an invalid field scrolls to it and focuses it', async ({
  onTestFinished,
}) => {
  const testRpc = await openDialog(onTestFinished)

  await expect.poll(() => input('prefix')).not.toBeNull()
  await page.elementLocator(input('prefix')).fill('')

  const body = document.querySelector('[data-slot="script-options-body"]')!
  body.scrollTop = body.scrollHeight
  await expect
    .element(page.elementLocator(input('prefix')))
    .not.toBeInViewport()

  await save().click()

  await expect.element(page.elementLocator(input('prefix'))).toHaveFocus()
  await expect.element(page.elementLocator(input('prefix'))).toBeInViewport()
  await expect
    .element(page.getByText(m.profile_script_options_error_required()))
    .toBeInViewport()
  await expect
    .element(
      page.getByText(m.profile_script_options_invalid_fields({ count: 1 })),
    )
    .toBeInViewport()
  expect(
    testRpc.invoke.mock.calls.some(
      ([method]) => method === 'set_script_transform_options',
    ),
  ).toBe(false)
})
