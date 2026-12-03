import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  AssistChip,
  ChipGroup,
  FilterChip,
  InputChip,
  SuggestionChip,
} from '@nyanpasu/ui/chip'

function mount(
  onTestFinished: (fn: () => void) => void,
  {
    disabled = false,
    onPressedChange,
  }: {
    disabled?: boolean
    onPressedChange?: (pressed: boolean) => void
  } = {},
) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  function Harness() {
    const [pressed, setPressed] = useState(false)
    return (
      <FilterChip
        pressed={pressed}
        disabled={disabled}
        onPressedChange={(next) => {
          onPressedChange?.(next)
          setPressed(next)
        }}
      >
        Hide unavailable
      </FilterChip>
    )
  }
  root.render(<Harness />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
  })
  return container
}

test('toggles with a click and with Space', async ({ onTestFinished }) => {
  const onPressedChange = vi.fn()
  mount(onTestFinished, { onPressedChange })
  const chip = page.getByRole('button', { name: 'Hide unavailable' })
  await expect.element(chip).toHaveAttribute('aria-pressed', 'false')

  await userEvent.click(chip)
  expect(onPressedChange).toHaveBeenLastCalledWith(true)
  await expect.element(chip).toHaveAttribute('aria-pressed', 'true')

  await userEvent.keyboard(' ')
  expect(onPressedChange).toHaveBeenLastCalledWith(false)
  await expect.element(chip).toHaveAttribute('aria-pressed', 'false')
})

test('renders the check icon only while pressed', async ({
  onTestFinished,
}) => {
  const container = mount(onTestFinished)
  const chip = page.getByRole('button', { name: 'Hide unavailable' })
  await expect.element(chip).toBeInTheDocument()
  expect(container.querySelector('[data-slot="filter-chip"]')).not.toBeNull()
  expect(container.querySelector('[data-slot="filter-chip-check"]')).toBeNull()

  await userEvent.click(chip)
  await expect
    .poll(() => container.querySelector('[data-slot="filter-chip-check"]'))
    .not.toBeNull()

  await userEvent.click(chip)
  await expect
    .poll(() => container.querySelector('[data-slot="filter-chip-check"]'))
    .toBeNull()
})

test('disabled chip does not toggle', async ({ onTestFinished }) => {
  const onPressedChange = vi.fn()
  mount(onTestFinished, { disabled: true, onPressedChange })
  const chip = page.getByRole('button', { name: 'Hide unavailable' })
  await expect.element(chip).toBeDisabled()
  await userEvent.click(chip, { force: true })
  expect(onPressedChange).not.toHaveBeenCalled()
  await expect.element(chip).toHaveAttribute('aria-pressed', 'false')
})

test('AssistChip and SuggestionChip handle clicks, leading icons, and disabled state', async () => {
  const onAssist = vi.fn()
  const onSuggest = vi.fn()

  await render(
    <ChipGroup aria-label="Smart chips">
      <AssistChip
        leading={<span data-testid="lead-icon">★</span>}
        onClick={onAssist}
      >
        Test Latency
      </AssistChip>
      <AssistChip disabled onClick={onAssist}>
        Disabled Assist
      </AssistChip>
      <SuggestionChip onClick={onSuggest}>Low Latency</SuggestionChip>
      <SuggestionChip disabled onClick={onSuggest}>
        Disabled Suggestion
      </SuggestionChip>
    </ChipGroup>,
  )

  const group = page.getByRole('group', { name: 'Smart chips' })
  await expect.element(group).toHaveAttribute('data-slot', 'chip-group')

  const assist = page.getByRole('button', { name: 'Test Latency' })
  await expect.element(assist).toHaveAttribute('data-slot', 'assist-chip')
  expect(
    assist.element().querySelector('[data-slot="assist-chip-leading"]'),
  ).not.toBeNull()
  await userEvent.click(assist)
  expect(onAssist).toHaveBeenCalledTimes(1)

  const suggestion = page.getByRole('button', { name: 'Low Latency' })
  await expect
    .element(suggestion)
    .toHaveAttribute('data-slot', 'suggestion-chip')
  await userEvent.click(suggestion)
  expect(onSuggest).toHaveBeenCalledTimes(1)

  await expect
    .element(page.getByRole('button', { name: 'Disabled Assist' }))
    .toBeDisabled()
  await expect
    .element(page.getByRole('button', { name: 'Disabled Suggestion' }))
    .toBeDisabled()
})

test('InputChip supports leading element, selection toggle, and trailing remove button without bubbling', async () => {
  const onSelect = vi.fn()
  const onRemove = vi.fn()

  function Example() {
    const [selected, setSelected] = useState(false)

    return (
      <ChipGroup aria-label="Rule tags">
        <InputChip
          leading={<span data-testid="avatar">HK</span>}
          selected={selected}
          onClick={() => {
            onSelect(!selected)
            setSelected((prev) => !prev)
          }}
          onRemove={onRemove}
          removeLabel="Remove HK-Edge"
        >
          HK-Edge
        </InputChip>
        <InputChip disabled onRemove={onRemove} removeLabel="Remove Locked">
          Locked
        </InputChip>
      </ChipGroup>
    )
  }

  await render(<Example />)

  const chipAction = page.getByRole('button', { name: 'HK-Edge' })
  const removeBtn = page.getByRole('button', { name: 'Remove HK-Edge' })

  await expect.element(chipAction).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(chipAction)
  expect(onSelect).toHaveBeenCalledWith(true)
  expect(onRemove).not.toHaveBeenCalled()
  await expect.element(chipAction).toHaveAttribute('aria-pressed', 'true')

  // Clicking remove calls onRemove without re-triggering onSelect
  await userEvent.click(removeBtn)
  expect(onRemove).toHaveBeenCalledTimes(1)
  expect(onSelect).toHaveBeenCalledTimes(1)

  // Disabled remove button cannot fire
  const lockedRemove = page.getByRole('button', { name: 'Remove Locked' })
  await expect.element(lockedRemove).toBeDisabled()
})

test('remove-only InputChip forwards DOM attributes to the chip root', async () => {
  const onRemove = vi.fn()

  await render(
    <>
      <span id="chip-desc">Active filter</span>
      <InputChip
        id="filter-tag"
        title="host: example.com"
        aria-describedby="chip-desc"
        data-test="remove-only-chip"
        onRemove={onRemove}
        removeLabel="Remove filter"
      >
        host: example.com
      </InputChip>
    </>,
  )

  const chip = document.querySelector<HTMLElement>('[data-slot="input-chip"]')!
  expect(chip.id).toBe('filter-tag')
  expect(chip.title).toBe('host: example.com')
  expect(chip.getAttribute('aria-describedby')).toBe('chip-desc')
  expect(chip.dataset.test).toBe('remove-only-chip')
})
