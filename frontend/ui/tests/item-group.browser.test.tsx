import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSplitAction,
  ItemSplitSwitch,
  ItemSwitch,
  ItemTitle,
} from '@nyanpasu/ui/item-group'

function mount(
  element: React.ReactNode,
  onTestFinished: (fn: () => void) => void,
) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
  })
  root.render(element)
  return container
}

test('ItemAction fires onClick when enabled and blocks when disabled', async ({
  onTestFinished,
}) => {
  const onActive = vi.fn()
  const onDisabled = vi.fn()
  const onDisabledLink = vi.fn((event: React.MouseEvent) => {
    event.preventDefault()
  })

  const container = mount(
    <ItemSection>
      <ItemSectionHeader>
        <ItemSectionTitle>Network</ItemSectionTitle>
      </ItemSectionHeader>
      <ItemGroup>
        <ItemAction
          title="Active entry"
          description="Opens details"
          value="Enabled"
          selected
          onClick={onActive}
        />
        <ItemAction
          title="Disabled entry"
          description="Not available"
          disabled
          onClick={onDisabled}
        />
        <ItemAction
          asChild
          title="Disabled link"
          disabled
          onClick={onDisabledLink}
        >
          <a href="#blocked" />
        </ItemAction>
      </ItemGroup>
    </ItemSection>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelectorAll('[data-slot="item-action"]').length)
    .toBe(3)

  const [activeButton, disabledButton, disabledLink] = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="item-action"]'),
  )

  expect(activeButton.getAttribute('aria-current')).toBe('true')
  expect(activeButton.hasAttribute('data-selected')).toBe(true)
  activeButton.click()
  expect(onActive).toHaveBeenCalledTimes(1)

  expect((disabledButton as HTMLButtonElement).disabled).toBe(true)
  disabledButton.click()
  expect(onDisabled).not.toHaveBeenCalled()

  expect(disabledLink.getAttribute('aria-disabled')).toBe('true')
  expect(disabledLink.getAttribute('tabindex')).toBe('-1')
  disabledLink.click()
  expect(onDisabledLink).not.toHaveBeenCalled()
})

test('ItemSwitch toggles via both switch control and row label', async ({
  onTestFinished,
}) => {
  const onChange = vi.fn()

  function Controlled() {
    const [checked, setChecked] = useState(false)

    return (
      <ItemGroup>
        <ItemSwitch
          title="Auto launch"
          description="Start automatically on login"
          checked={checked}
          onCheckedChange={(next) => {
            setChecked(next)
            onChange(next)
          }}
        />
        <ItemSwitch title="Locked switch" checked={false} disabled />
      </ItemGroup>
    )
  }

  const container = mount(<Controlled />, onTestFinished)

  await expect
    .poll(() => container.querySelectorAll('[data-slot="item-switch"]').length)
    .toBe(2)

  const [firstRow, disabledRow] = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="item-switch"]'),
  )
  const label = firstRow.querySelector<HTMLLabelElement>('label')!
  const switchBtn = firstRow.querySelector<HTMLButtonElement>(
    '[data-slot="switch"]',
  )!

  expect(switchBtn.getAttribute('aria-labelledby')).toBeTruthy()
  expect(switchBtn.getAttribute('aria-describedby')).toBeTruthy()

  label.click()
  await expect.poll(() => switchBtn.getAttribute('data-state')).toBe('checked')
  expect(onChange).toHaveBeenLastCalledWith(true)

  switchBtn.click()
  await expect
    .poll(() => switchBtn.getAttribute('data-state'))
    .toBe('unchecked')
  expect(onChange).toHaveBeenLastCalledWith(false)

  const disabledSwitch = disabledRow.querySelector<HTMLButtonElement>(
    '[data-slot="switch"]',
  )!
  expect(disabledSwitch.disabled).toBe(true)
})

test('ItemSplitSwitch blocks detail action when unchecked and enables it when checked', async ({
  onTestFinished,
}) => {
  const onAction = vi.fn()
  const onLinkAction = vi.fn((event: React.MouseEvent) => {
    event.preventDefault()
  })

  function Controlled() {
    const [enabled, setEnabled] = useState(false)

    return (
      <ItemGroup>
        <ItemSplitSwitch
          title="Proxy guard"
          description="Keep system proxy settings enforced"
          checked={enabled}
          onCheckedChange={setEnabled}
          onAction={onAction}
        />
        <ItemSplitSwitch
          title="Network rules"
          description="Automatic profile switching"
          checked={enabled}
          onCheckedChange={setEnabled}
          actionAsChild
          onAction={onLinkAction}
        >
          <a href="#rules" />
        </ItemSplitSwitch>
        <Item>
          <ItemContent>
            <ItemTitle>Static item</ItemTitle>
            <ItemDescription>Non-interactive info row</ItemDescription>
          </ItemContent>
        </Item>
      </ItemGroup>
    )
  }

  const container = mount(<Controlled />, onTestFinished)

  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="item-split-switch"]').length,
    )
    .toBe(2)

  const [buttonRow, linkRow] = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="item-split-switch"]'),
  )

  const actionButton = buttonRow.querySelector<HTMLButtonElement>(
    '[data-slot="item-split-switch-action"]',
  )!
  const actionLink = linkRow.querySelector<HTMLAnchorElement>(
    '[data-slot="item-split-switch-action"]',
  )!
  const switchControl = buttonRow.querySelector<HTMLButtonElement>(
    '[data-slot="switch"]',
  )!
  const switchArea = buttonRow.querySelector<HTMLElement>(
    '[data-slot="item-split-switch-control"]',
  )!

  // While unchecked, detail targets and the surrounding switch padding are inert;
  // only the Switch button itself can be clicked to enable.
  expect(actionButton.disabled).toBe(true)
  expect(actionLink.getAttribute('aria-disabled')).toBe('true')
  actionButton.click()
  actionLink.click()
  switchArea.click()
  expect(onAction).not.toHaveBeenCalled()
  expect(onLinkAction).not.toHaveBeenCalled()
  expect(switchControl.getAttribute('data-state')).toBe('unchecked')

  // Turn the switch on -> detail targets become interactive.
  switchControl.click()
  await expect.poll(() => actionButton.disabled).toBe(false)
  expect(actionLink.getAttribute('aria-disabled')).toBeNull()

  actionButton.click()
  actionLink.click()
  expect(onAction).toHaveBeenCalledTimes(1)
  expect(onLinkAction).toHaveBeenCalledTimes(1)

  // When enabled, clicking the blank area around the switch also triggers the
  // row's detail action without toggling the switch off.
  switchArea.click()
  expect(onAction).toHaveBeenCalledTimes(2)
  expect(switchControl.getAttribute('data-state')).toBe('checked')
})

test('disabled ItemSplitSwitch blocks both detail action and switch toggle', async ({
  onTestFinished,
}) => {
  const onAction = vi.fn()
  const onCheckedChange = vi.fn()

  const container = mount(
    <ItemGroup>
      <ItemSplitSwitch
        title="Disabled feature"
        description="Unavailable in current mode"
        checked
        disabled
        onCheckedChange={onCheckedChange}
        onAction={onAction}
      />
    </ItemGroup>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-slot="item-split-switch"]'))
    .not.toBeNull()

  const row = container.querySelector<HTMLElement>(
    '[data-slot="item-split-switch"]',
  )!
  const actionButton = row.querySelector<HTMLButtonElement>(
    '[data-slot="item-split-switch-action"]',
  )!
  const switchControl = row.querySelector<HTMLButtonElement>(
    '[data-slot="switch"]',
  )!
  const switchArea = row.querySelector<HTMLElement>(
    '[data-slot="item-split-switch-control"]',
  )!

  expect(actionButton.disabled).toBe(true)
  expect(switchControl.disabled).toBe(true)

  actionButton.click()
  switchArea.click()
  switchControl.click()

  expect(onAction).not.toHaveBeenCalled()
  expect(onCheckedChange).not.toHaveBeenCalled()
})

test('ItemSplitAction separates detail navigation from the trailing action button', async ({
  onTestFinished,
}) => {
  const onNavigate = vi.fn((event: React.MouseEvent) => {
    event.preventDefault()
  })
  const onButton = vi.fn()

  const container = mount(
    <ItemGroup>
      <ItemSplitAction
        title="Alpha"
        description="Not installed"
        trailing={
          <Button variant="tonal" size="sm" onClick={onButton}>
            Download
          </Button>
        }
      >
        <a href="#alpha" onClick={onNavigate} />
      </ItemSplitAction>
      <ItemSplitAction title="Stable" description="1.19.36 · Bundled" selected>
        <a href="#stable" onClick={onNavigate} />
      </ItemSplitAction>
    </ItemGroup>,
    onTestFinished,
  )

  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="item-split-action"]').length,
    )
    .toBe(2)

  const [withAction, withoutAction] = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="item-split-action"]'),
  )

  // Valid HTML: trailing button is never nested inside the detail anchor.
  const detailLink = withAction.querySelector<HTMLAnchorElement>(
    '[data-slot="item-split-action-detail"]',
  )!
  const actionButton = withAction.querySelector<HTMLButtonElement>(
    '[data-slot="item-split-action-control"] button',
  )!
  expect(detailLink.contains(actionButton)).toBe(false)
  expect(
    withAction.querySelector('[data-slot="item-split-action-divider"]'),
  ).not.toBeNull()

  // Without `trailing`, there is no divider or control zone, and `selected` marks the row.
  expect(
    withoutAction.querySelector('[data-slot="item-split-action-divider"]'),
  ).toBeNull()
  expect(
    withoutAction.querySelector('[data-slot="item-split-action-control"]'),
  ).toBeNull()
  expect(withoutAction.hasAttribute('data-selected')).toBe(true)
  expect(
    withoutAction
      .querySelector('[data-slot="item-split-action-detail"]')
      ?.getAttribute('aria-current'),
  ).toBe('true')

  // Clicking the trailing button triggers only the button, never the row or its ripple.
  actionButton.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0 }),
  )
  actionButton.click()
  expect(onButton).toHaveBeenCalledTimes(1)
  expect(onNavigate).not.toHaveBeenCalled()
  expect(detailLink.querySelector('[data-slot="ripple"] span')).toBeNull()

  // Clicking the detail link navigates without triggering the trailing button.
  detailLink.click()
  expect(onNavigate).toHaveBeenCalledTimes(1)
  expect(onButton).toHaveBeenCalledTimes(1)
})

test('ItemSplitAction keeps the detail target usable when its trailing action is disabled', async ({
  onTestFinished,
}) => {
  const onDetail = vi.fn()
  const onButton = vi.fn()

  const container = mount(
    <ItemGroup>
      <ItemSplitAction
        title="ClashRS"
        description="0.9.4 · Managed"
        trailing={
          <Button variant="tonal" size="sm" disabled onClick={onButton}>
            Switch
          </Button>
        }
      >
        <button type="button" onClick={onDetail} />
      </ItemSplitAction>
    </ItemGroup>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-slot="item-split-action"]'))
    .not.toBeNull()

  const row = container.querySelector<HTMLElement>(
    '[data-slot="item-split-action"]',
  )!
  const detail = row.querySelector<HTMLButtonElement>(
    '[data-slot="item-split-action-detail"]',
  )!
  const controlArea = row.querySelector<HTMLElement>(
    '[data-slot="item-split-action-control"]',
  )!
  const button = controlArea.querySelector<HTMLButtonElement>('button')!

  expect(button.disabled).toBe(true)
  expect(detail.disabled).toBe(false)

  // Clicking the control area or disabled button must not trigger the row.
  button.click()
  controlArea.click()
  expect(onButton).not.toHaveBeenCalled()
  expect(onDetail).not.toHaveBeenCalled()

  // The detail target itself stays interactive.
  detail.click()
  expect(onDetail).toHaveBeenCalledTimes(1)
})

test('ItemSplitAction animates row height smoothly when footer expands and removes control zone when action leaves', async ({
  onTestFinished,
}) => {
  function Demo() {
    const [showProgress, setShowProgress] = useState(false)
    const [inUse, setInUse] = useState(false)

    return (
      <div>
        <button
          type="button"
          data-testid="toggle-progress"
          onClick={() => setShowProgress((v) => !v)}
        >
          Toggle progress
        </button>
        <button
          type="button"
          data-testid="mark-in-use"
          onClick={() => setInUse(true)}
        >
          Mark in use
        </button>
        <ItemGroup>
          <ItemSplitAction
            title="Alpha"
            description="Not installed"
            selected={inUse}
            trailing={
              inUse ? null : (
                <Button variant="tonal" size="sm">
                  Download
                </Button>
              )
            }
            footer={
              showProgress ? (
                <div style={{ height: 36 }}>6.1 MB / 14.5 MB</div>
              ) : null
            }
          >
            <button type="button" />
          </ItemSplitAction>
        </ItemGroup>
      </div>
    )
  }

  const container = mount(<Demo />, onTestFinished)

  await expect
    .poll(() => container.querySelector('[data-slot="item-split-action"]'))
    .not.toBeNull()

  const row = container.querySelector<HTMLElement>(
    '[data-slot="item-split-action"]',
  )!
  const initialHeight = row.getBoundingClientRect().height

  const observedHeights: number[] = []
  let sampling = true
  const sample = () => {
    observedHeights.push(row.getBoundingClientRect().height)
    if (sampling) {
      requestAnimationFrame(sample)
    }
  }
  const rafId = requestAnimationFrame(sample)

  container
    .querySelector<HTMLButtonElement>('[data-testid="toggle-progress"]')!
    .click()

  await expect
    .poll(() => row.getBoundingClientRect().height)
    .toBeGreaterThanOrEqual(initialHeight + 35)

  sampling = false
  cancelAnimationFrame(rafId)

  const finalHeight = row.getBoundingClientRect().height
  const hasIntermediate = observedHeights.some(
    (h) => h > initialHeight + 1 && h < finalHeight - 1,
  )
  expect(hasIntermediate).toBe(true)

  // Removing the action collapses and unmounts the divider and control zone.
  container
    .querySelector<HTMLButtonElement>('[data-testid="mark-in-use"]')!
    .click()

  await expect
    .poll(() => row.querySelector('[data-slot="item-split-action-divider"]'))
    .toBeNull()
})
