import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { AlertDialog, AlertDialogTrigger } from '@nyanpasu/ui/alert-dialog'
import { Switch } from '@nyanpasu/ui/switch'

function trackColors(element: Element) {
  const style = getComputedStyle(element)

  return {
    backgroundColor: style.backgroundColor,
    borderColor: style.borderColor,
  }
}

test('Switch keeps checked and unchecked track colors when slotted inside AlertDialogTrigger', async ({
  onTestFinished,
}) => {
  const view = await render(
    <div>
      <Switch aria-label="Standalone checked" checked />
      <Switch aria-label="Standalone unchecked" checked={false} />

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Switch aria-label="Slotted checked" checked />
        </AlertDialogTrigger>
      </AlertDialog>

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Switch aria-label="Slotted unchecked" checked={false} />
        </AlertDialogTrigger>
      </AlertDialog>
    </div>,
  )
  onTestFinished(async () => {
    await view.unmount()
    document.documentElement.classList.remove('dark')
  })

  const standaloneChecked = view.getByRole('switch', {
    name: 'Standalone checked',
  })
  const standaloneUnchecked = view.getByRole('switch', {
    name: 'Standalone unchecked',
  })
  const slottedChecked = view.getByRole('switch', { name: 'Slotted checked' })
  const slottedUnchecked = view.getByRole('switch', {
    name: 'Slotted unchecked',
  })

  await expect.element(slottedChecked).toBeChecked()
  await expect.element(slottedUnchecked).not.toBeChecked()
  expect(slottedChecked.element().getAttribute('data-state')).toBe('closed')
  expect(slottedUnchecked.element().getAttribute('data-state')).toBe('closed')

  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark)

    await expect
      .poll(() => trackColors(slottedChecked.element()))
      .toEqual(trackColors(standaloneChecked.element()))
    await expect
      .poll(() => trackColors(slottedUnchecked.element()))
      .toEqual(trackColors(standaloneUnchecked.element()))

    const checkedStyle = trackColors(slottedChecked.element())
    const uncheckedStyle = trackColors(slottedUnchecked.element())
    expect(checkedStyle.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    expect(checkedStyle.backgroundColor).not.toBe(
      uncheckedStyle.backgroundColor,
    )
    expect(checkedStyle.borderColor).toBe('rgba(0, 0, 0, 0)')
  }
})

test('uncontrolled Switch updates track colors when toggled', async ({
  onTestFinished,
}) => {
  const view = await render(
    <div>
      <Switch aria-label="Reference checked" checked />
      <Switch aria-label="Reference unchecked" checked={false} />
      <Switch aria-label="Uncontrolled" defaultChecked={false} />
    </div>,
  )
  onTestFinished(async () => {
    await view.unmount()
  })

  const referenceChecked = view.getByRole('switch', {
    name: 'Reference checked',
  })
  const referenceUnchecked = view.getByRole('switch', {
    name: 'Reference unchecked',
  })
  const uncontrolled = view.getByRole('switch', { name: 'Uncontrolled' })

  await expect.element(uncontrolled).not.toBeChecked()
  expect(trackColors(uncontrolled.element())).toEqual(
    trackColors(referenceUnchecked.element()),
  )

  await uncontrolled.click()
  await expect.element(uncontrolled).toBeChecked()
  await expect
    .poll(() => trackColors(uncontrolled.element()))
    .toEqual(trackColors(referenceChecked.element()))
})
