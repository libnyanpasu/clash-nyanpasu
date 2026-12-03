import { useState, type MouseEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  useAlertDialog,
} from '@nyanpasu/ui/alert-dialog'

function mount(element: ReactNode, onTestFinished: (fn: () => void) => void) {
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

test('AlertDialog opens with alertdialog role, slots, focuses cancel, and runs onExitComplete on close', async ({
  onTestFinished,
}) => {
  const onExitComplete = vi.fn()

  const container = mount(
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <button type="button" data-test="open-alert-dialog">
          Open Confirm
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent size="sm" onExitComplete={onExitComplete}>
        <AlertDialogHeader>
          <AlertDialogTitle>Reload Core?</AlertDialogTitle>
          <AlertDialogDescription>
            Active connections may reset briefly.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Reload</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="open-alert-dialog"]'))
    .not.toBeNull()

  container
    .querySelector<HTMLButtonElement>('[data-test="open-alert-dialog"]')!
    .click()

  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .not.toBeNull()

  const content = document.querySelector<HTMLElement>(
    '[data-slot="alert-dialog-content"]',
  )!
  const overlay = document.querySelector<HTMLElement>(
    '[data-slot="alert-dialog-overlay"]',
  )!
  const cancelBtn = document.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-cancel"]',
  )!
  const actionBtn = document.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-action"]',
  )!

  expect(content.getAttribute('role')).toBe('alertdialog')
  expect(content.className).toContain('w-[min(92vw,22rem)]')
  expect(content.className).toContain('bg-surface-container-high')
  expect(content.className).toContain('rounded-extra-large')
  expect(overlay.className).toContain('bg-scrim/32')
  expect(
    document.querySelector('[data-slot="alert-dialog-header"]'),
  ).not.toBeNull()
  expect(
    document.querySelector('[data-slot="alert-dialog-title"]')?.textContent,
  ).toBe('Reload Core?')
  expect(
    document.querySelector('[data-slot="alert-dialog-description"]')
      ?.textContent,
  ).toBe('Active connections may reset briefly.')
  expect(
    document.querySelector('[data-slot="alert-dialog-footer"]'),
  ).not.toBeNull()
  expect(actionBtn.dataset.destructive).toBeUndefined()

  await expect.poll(() => document.activeElement).toBe(cancelBtn)

  cancelBtn.click()
  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .toBeNull()
  expect(onExitComplete).toHaveBeenCalledTimes(1)
})

test('AlertDialogContent tone="destructive" propagates error styling to AlertDialogAction', async ({
  onTestFinished,
}) => {
  const onConfirm = vi.fn()

  const container = mount(
    <AlertDialog defaultOpen>
      <AlertDialogContent tone="destructive">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Profile?</AlertDialogTitle>
          <AlertDialogDescription>
            This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
    onTestFinished,
  )

  expect(container).toBeDefined()

  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .not.toBeNull()

  const content = document.querySelector<HTMLElement>(
    '[data-slot="alert-dialog-content"]',
  )!
  const actionBtn = document.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-action"]',
  )!

  expect(content.dataset.tone).toBe('destructive')
  expect(actionBtn.dataset.destructive).toBe('true')
  expect(actionBtn.className).toContain('bg-error')
  expect(actionBtn.className).toContain('text-on-error')

  actionBtn.click()
  expect(onConfirm).toHaveBeenCalledTimes(1)
  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .toBeNull()
})

test('AlertDialog supports async loading confirmation and locks Escape while pending', async ({
  onTestFinished,
}) => {
  let resolveAction: (() => void) | undefined
  const onDone = vi.fn()

  function AsyncConfirm() {
    const { setOpen } = useAlertDialog()
    const [pending, setPending] = useState(false)

    const handleConfirm = async (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      setPending(true)
      await new Promise<void>((resolve) => {
        resolveAction = resolve
      })
      onDone()
      setPending(false)
      setOpen(false)
    }

    return (
      <>
        <AlertDialogTrigger asChild>
          <button type="button" data-test="open-async">
            Purge
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent tone="destructive" dismissible={!pending}>
          <AlertDialogHeader>
            <AlertDialogTitle>Purge Cache?</AlertDialogTitle>
            <AlertDialogDescription>
              Clears all downloaded ruleset caches.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              loading={pending}
              disabled={pending}
              onClick={handleConfirm}
            >
              Purge
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </>
    )
  }

  const container = mount(
    <AlertDialog>
      <AsyncConfirm />
    </AlertDialog>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="open-async"]'))
    .not.toBeNull()

  container
    .querySelector<HTMLButtonElement>('[data-test="open-async"]')!
    .click()

  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-action"]'))
    .not.toBeNull()

  const actionBtn = document.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-action"]',
  )!
  const cancelBtn = document.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-cancel"]',
  )!

  actionBtn.click()
  await expect.poll(() => actionBtn.getAttribute('aria-busy')).toBe('true')
  expect(actionBtn.disabled).toBe(true)
  expect(cancelBtn.disabled).toBe(true)

  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(
    document.querySelector('[data-slot="alert-dialog-content"]'),
  ).not.toBeNull()

  resolveAction?.()
  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .toBeNull()
  expect(onDone).toHaveBeenCalledTimes(1)
})

test('AlertDialog grows out of its AlertDialogTrigger via shared Modal layout animation and shrinks back', async ({
  onTestFinished,
}) => {
  const style = document.createElement('style')
  style.textContent = `
    .fixed { position: fixed }
    .absolute { position: absolute }
    .relative { position: relative }
    .inset-0 { inset: 0 }
    .grid { display: grid }
    .place-items-center { place-items: center }
    .size-full { width: 100%; height: 100% }
  `
  document.head.append(style)
  onTestFinished(() => style.remove())

  const container = mount(
    <AlertDialog>
      <AlertDialogTrigger style={{ width: 64, height: 24 }}>
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent tone="destructive">
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm Deletion</AlertDialogTitle>
          <AlertDialogDescription>Permanent action.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Confirm</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
    onTestFinished,
  )

  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-trigger"]'))
    .not.toBeNull()

  const trigger = container.querySelector<HTMLButtonElement>(
    '[data-slot="alert-dialog-trigger"]',
  )!
  const placeholder = trigger.querySelector<HTMLElement>(
    '[data-slot="modal-trigger-placeholder"]',
  )!
  expect(placeholder).not.toBeNull()
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

  const translation = (element: HTMLElement) => {
    const transform = getComputedStyle(element).transform
    return transform === 'none' ? 0 : Math.abs(new DOMMatrix(transform).m41)
  }

  let openingTranslation = 0
  let closingTranslation = 0
  const observer = new MutationObserver(() => {
    const content = document.querySelector<HTMLElement>(
      '[data-slot="alert-dialog-content"]',
    )
    if (content) {
      openingTranslation = Math.max(openingTranslation, translation(content))
    }
    closingTranslation = Math.max(closingTranslation, translation(placeholder))
  })
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
  })
  onTestFinished(() => observer.disconnect())

  trigger.click()
  await expect.poll(() => openingTranslation).toBeGreaterThan(50)

  const content = document.querySelector<HTMLElement>(
    '[data-slot="alert-dialog-content"]',
  )!
  expect(content.dataset.layoutId).toBe(trigger.dataset.layoutId)
  await expect.poll(() => translation(content)).toBeLessThan(1)

  closingTranslation = 0
  document
    .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-cancel"]')!
    .click()
  await expect.poll(() => closingTranslation).toBeGreaterThan(50)
  await expect
    .poll(() => document.querySelector('[data-slot="alert-dialog-content"]'))
    .toBeNull()
})

test('AlertDialogAction and AlertDialogCancel forward disabled state to asChild buttons', async ({
  onTestFinished,
}) => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()

  mount(
    <AlertDialog defaultOpen>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Lock Action?</AlertDialogTitle>
          <AlertDialogDescription>Pending state.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild disabled onClick={onCancel}>
            <button type="button" data-test="slotted-cancel">
              Cancel
            </button>
          </AlertDialogCancel>
          <AlertDialogAction asChild disabled onClick={onConfirm}>
            <button type="button" data-test="slotted-action">
              Confirm
            </button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
    onTestFinished,
  )

  await expect
    .poll(() => document.querySelector('[data-test="slotted-action"]'))
    .not.toBeNull()

  const cancelBtn = document.querySelector<HTMLButtonElement>(
    '[data-test="slotted-cancel"]',
  )!
  const actionBtn = document.querySelector<HTMLButtonElement>(
    '[data-test="slotted-action"]',
  )!

  expect(cancelBtn.disabled).toBe(true)
  expect(cancelBtn.getAttribute('aria-disabled')).toBe('true')
  expect(actionBtn.disabled).toBe(true)
  expect(actionBtn.getAttribute('aria-disabled')).toBe('true')

  cancelBtn.click()
  actionBtn.click()
  expect(onCancel).not.toHaveBeenCalled()
  expect(onConfirm).not.toHaveBeenCalled()
  expect(
    document.querySelector('[data-slot="alert-dialog-content"]'),
  ).not.toBeNull()
})
