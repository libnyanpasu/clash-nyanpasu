import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import '@/assets/styles/tailwind.css'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  StandardButtonGroup,
  StandardButtonGroupItem,
} from '@nyanpasu/ui/button-group'

test('ConnectedButtonGroup supports single select, keyboard arrow navigation, and keeps neighbor widths stable', async () => {
  function Example() {
    const [mode, setMode] = useState('rule')

    return (
      <ConnectedButtonGroup
        type="single"
        size="sm"
        value={mode}
        onValueChange={(next) => {
          if (next) setMode(next)
        }}
      >
        <ConnectedButtonGroupItem value="rule">Rule</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="global">
          Global
        </ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="direct">
          Direct
        </ConnectedButtonGroupItem>
      </ConnectedButtonGroup>
    )
  }

  await render(<Example />)

  const rule = page.getByRole('radio', { name: 'Rule' })
  const globalBtn = page.getByRole('radio', { name: 'Global' })
  const direct = page.getByRole('radio', { name: 'Direct' })

  await expect.element(rule).toHaveAttribute('aria-checked', 'true')
  await expect.element(globalBtn).toHaveAttribute('aria-checked', 'false')

  // Minimum 48px touch width on sm items
  expect(rule.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(
    48,
  )

  const initialRuleWidth = rule.element().getBoundingClientRect().width
  const initialDirectWidth = direct.element().getBoundingClientRect().width

  await userEvent.click(globalBtn)
  await expect.element(globalBtn).toHaveAttribute('aria-checked', 'true')
  await expect.element(globalBtn).toHaveAttribute('data-state', 'on')
  expect(globalBtn.element().className).toContain(
    'data-[state=on]:rounded-full',
  )

  // Neighbor widths do not shift on selection
  expect(
    Math.abs(rule.element().getBoundingClientRect().width - initialRuleWidth),
  ).toBeLessThan(0.5)
  expect(
    Math.abs(
      direct.element().getBoundingClientRect().width - initialDirectWidth,
    ),
  ).toBeLessThan(0.5)

  // Keyboard arrow navigation moves focus to next item
  globalBtn.element().focus()
  await userEvent.keyboard('{ArrowRight}')
  expect(document.activeElement).toBe(direct.element())
  await userEvent.keyboard(' ')
  await expect.element(direct).toHaveAttribute('aria-checked', 'true')
})

test('ConnectedButtonGroup supports multiple selection and disabled items', async () => {
  function Example() {
    const [values, setValues] = useState<string[]>(['tcp'])

    return (
      <ConnectedButtonGroup
        type="multiple"
        size="xs"
        shape="square"
        color="primary"
        value={values}
        onValueChange={setValues}
      >
        <ConnectedButtonGroupItem value="tcp">TCP</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="udp">UDP</ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="quic" disabled>
          QUIC
        </ConnectedButtonGroupItem>
      </ConnectedButtonGroup>
    )
  }

  await render(<Example />)

  const tcp = page.getByRole('button', { name: 'TCP' })
  const udp = page.getByRole('button', { name: 'UDP' })
  const quic = page.getByRole('button', { name: 'QUIC' })

  await expect.element(tcp).toHaveAttribute('aria-pressed', 'true')
  await expect.element(udp).toHaveAttribute('aria-pressed', 'false')
  await expect.element(quic).toBeDisabled()

  expect(tcp.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(48)

  await userEvent.click(udp)
  await expect.element(tcp).toHaveAttribute('aria-pressed', 'true')
  await expect.element(udp).toHaveAttribute('aria-pressed', 'true')
})

test('StandardButtonGroup marks pressed item and yielding siblings on press', async () => {
  const onRun = vi.fn()

  function Example() {
    const [pinned, setPinned] = useState(false)

    return (
      <StandardButtonGroup size="sm" variant="tonal" aria-label="Primary tools">
        <StandardButtonGroupItem variant="flat" onClick={onRun}>
          Run
        </StandardButtonGroupItem>
        <StandardButtonGroupItem
          selected={pinned}
          onClick={() => setPinned((prev) => !prev)}
        >
          Pin
        </StandardButtonGroupItem>
        <StandardButtonGroupItem>Share</StandardButtonGroupItem>
      </StandardButtonGroup>
    )
  }

  await render(<Example />)

  const group = page.getByRole('group', { name: 'Primary tools' })
  await expect
    .element(group)
    .toHaveAttribute('data-slot', 'standard-button-group')

  const run = page.getByRole('button', { name: 'Run' })
  const pin = page.getByRole('button', { name: 'Pin' })
  const share = page.getByRole('button', { name: 'Share' })

  // Dispatch pointerdown to verify active press & yielding sibling state
  run
    .element()
    .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  await expect.element(run).toHaveAttribute('data-pressed', 'true')
  await expect.element(pin).toHaveAttribute('data-yielding', 'true')
  await expect.element(share).toHaveAttribute('data-yielding', 'true')

  run.element().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
  await expect.element(run).not.toHaveAttribute('data-pressed')
  await expect.element(pin).not.toHaveAttribute('data-yielding')

  await userEvent.click(run)
  expect(onRun).toHaveBeenCalledTimes(1)

  await expect.element(pin).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(pin)
  await expect.element(pin).toHaveAttribute('aria-pressed', 'true')
})

test('ConnectedButtonGroupItem supports asChild without throwing', async () => {
  await render(
    <ConnectedButtonGroup type="single" defaultValue="docs">
      <ConnectedButtonGroupItem value="docs" asChild>
        <a href="#docs">Docs</a>
      </ConnectedButtonGroupItem>
      <ConnectedButtonGroupItem value="api" asChild>
        <a href="#api">API</a>
      </ConnectedButtonGroupItem>
    </ConnectedButtonGroup>,
  )

  const docs = page.getByRole('radio', { name: 'Docs' })
  await expect.element(docs).toHaveAttribute('href', '#docs')
  await expect.element(docs).toHaveAttribute('aria-checked', 'true')
})
