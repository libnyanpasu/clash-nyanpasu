import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from '@nyanpasu/ui/combobox'

test('Combobox filters items, navigates with keyboard, and updates single selection', async () => {
  function Demo() {
    const [value, setValue] = useState('tokyo')

    return (
      <Combobox value={value} onValueChange={setValue}>
        <ComboboxTrigger aria-label="Exit node">
          <ComboboxValue placeholder="Select exit node" />
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxInput placeholder="Search nodes..." />
          <ComboboxList>
            <ComboboxEmpty>No nodes matched.</ComboboxEmpty>
            <ComboboxGroup heading="Asia">
              <ComboboxItem value="tokyo">Tokyo 01</ComboboxItem>
              <ComboboxItem value="singapore">Singapore 02</ComboboxItem>
            </ComboboxGroup>
            <ComboboxGroup heading="Europe">
              <ComboboxItem value="frankfurt">Frankfurt 01</ComboboxItem>
            </ComboboxGroup>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    )
  }

  await render(<Demo />)

  const trigger = page.getByRole('combobox', { name: 'Exit node' })
  await expect
    .poll(
      () =>
        trigger.element().querySelector('[data-slot="combobox-value"]')
          ?.textContent,
    )
    .toBe('Tokyo 01')

  await trigger.click()

  const searchInput = page.getByPlaceholder('Search nodes...')
  await expect.element(searchInput).toBeVisible()

  // Filter down to non-matching query -> empty state appears.
  await userEvent.fill(searchInput, 'antarctica')
  await expect.element(page.getByText('No nodes matched.')).toBeVisible()

  // Clear and filter to 'frank' -> Frankfurt 01 matches, select with Enter.
  await userEvent.fill(searchInput, 'frank')
  const frankfurt = page.getByRole('option', { name: 'Frankfurt 01' })
  await expect.element(frankfurt).toBeVisible()

  await userEvent.keyboard('{Enter}')

  await expect
    .poll(
      () =>
        trigger.element().querySelector('[data-slot="combobox-value"]')
          ?.textContent,
    )
    .toBe('Frankfurt 01')
  await expect
    .poll(() => document.querySelector('[data-slot="combobox-content"]'))
    .toBeNull()

  // Reopen and navigate with ArrowDown / ArrowUp / Escape.
  await trigger.click()
  await expect.element(page.getByPlaceholder('Search nodes...')).toBeVisible()
  await userEvent.keyboard('{ArrowDown}')
  await userEvent.keyboard('{Escape}')
  await expect
    .poll(() => document.querySelector('[data-slot="combobox-content"]'))
    .toBeNull()
})

test('Combobox supports multiple selection without closing popover on toggle', async () => {
  function MultiDemo() {
    const [values, setValues] = useState<string[]>(['wireguard'])

    return (
      <Combobox multiple value={values} onValueChange={setValues}>
        <ComboboxTrigger aria-label="Protocols">
          <ComboboxValue placeholder="Protocols" />
        </ComboboxTrigger>
        <ComboboxContent>
          <ComboboxInput placeholder="Filter protocols..." />
          <ComboboxList>
            <ComboboxItem value="wireguard">WireGuard</ComboboxItem>
            <ComboboxItem value="hysteria2">Hysteria 2</ComboboxItem>
            <ComboboxItem value="trojan">Trojan</ComboboxItem>
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    )
  }

  await render(<MultiDemo />)

  const trigger = page.getByRole('combobox', { name: 'Protocols' })
  await expect
    .poll(
      () =>
        trigger.element().querySelector('[data-slot="combobox-value"]')
          ?.textContent,
    )
    .toBe('WireGuard')

  await trigger.click()
  await page.getByRole('option', { name: 'Hysteria 2' }).click()

  // Popover remains open in multiple mode and both items are checked.
  expect(
    document.querySelector('[data-slot="combobox-content"]'),
  ).not.toBeNull()
  await expect
    .poll(
      () =>
        trigger.element().querySelector('[data-slot="combobox-value"]')
          ?.textContent,
    )
    .toBe('WireGuard, Hysteria 2')
  expect(
    page
      .getByRole('option', { name: 'Hysteria 2' })
      .element()
      .getAttribute('aria-selected'),
  ).toBe('true')
})

test('Combobox preserves input editing keys, ignores IME Enter, clears via keyboard, and respects asChild disabled trigger', async () => {
  function Demo() {
    const [value, setValue] = useState('tokyo')

    return (
      <>
        <Combobox value={value} onValueChange={setValue}>
          <ComboboxTrigger aria-label="Node">
            <ComboboxValue placeholder="Select node" />
          </ComboboxTrigger>
          <ComboboxContent>
            <ComboboxInput placeholder="Search nodes..." />
            <ComboboxList>
              <ComboboxItem value="tokyo">Tokyo 01</ComboboxItem>
              <ComboboxItem value="singapore">Singapore 02</ComboboxItem>
            </ComboboxList>
          </ComboboxContent>
        </Combobox>

        <Combobox value={value} onValueChange={setValue}>
          <ComboboxTrigger asChild disabled aria-label="Disabled Trigger">
            <button type="button">Disabled Trigger</button>
          </ComboboxTrigger>
          <ComboboxContent>
            <ComboboxList>
              <ComboboxItem value="tokyo">Tokyo 01</ComboboxItem>
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </>
    )
  }

  await render(<Demo />)

  const disabledTrigger = page.getByRole('combobox', {
    name: 'Disabled Trigger',
  })
  await expect.element(disabledTrigger).toBeDisabled()
  await userEvent.click(disabledTrigger, { force: true })
  expect(document.querySelector('[data-slot="combobox-content"]')).toBeNull()

  const trigger = page.getByRole('combobox', { name: 'Node' })
  await trigger.click()

  const input = page.getByPlaceholder('Search nodes...')
  await userEvent.fill(input, 'sing')

  // IME composing Enter should not commit selection or close the popup.
  input.element().dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    }),
  )
  expect(
    document.querySelector('[data-slot="combobox-content"]'),
  ).not.toBeNull()

  // Home / End inside the search input should move caret, not jump list highlight.
  const inputEl = input.element() as HTMLInputElement
  inputEl.setSelectionRange(4, 4)
  await userEvent.keyboard('{Home}')
  expect(inputEl.selectionStart).toBe(0)
  await userEvent.keyboard('{End}')
  expect(inputEl.selectionStart).toBe(4)

  // Tabbing to Clear search and pressing Enter clears query without closing/selecting.
  const clearBtn = page.getByRole('button', { name: 'Clear search' })
  clearBtn.element().focus()
  await userEvent.keyboard('{Enter}')
  await expect.element(input).toHaveValue('')
  expect(
    document.querySelector('[data-slot="combobox-content"]'),
  ).not.toBeNull()
})
