import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import {
  Alert,
  AlertAction,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  type AlertTone,
} from '@nyanpasu/ui/alert'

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

test('Alert assigns role="alert" for error tone, role="status" otherwise, and allows override', async ({
  onTestFinished,
}) => {
  const container = mount(
    <div>
      <Alert data-test="neutral">Neutral notice</Alert>
      <Alert data-test="error" tone="error">
        Critical failure
      </Alert>
      <Alert data-test="override" tone="error" role="note">
        Static note
      </Alert>
    </div>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="neutral"]'))
    .not.toBeNull()

  const neutral = container.querySelector<HTMLElement>('[data-test="neutral"]')!
  const error = container.querySelector<HTMLElement>('[data-test="error"]')!
  const override = container.querySelector<HTMLElement>(
    '[data-test="override"]',
  )!

  expect(neutral.getAttribute('role')).toBe('status')
  expect(neutral.dataset.slot).toBe('alert')
  expect(neutral.dataset.tone).toBe('neutral')
  expect(neutral.dataset.variant).toBe('tonal')

  expect(error.getAttribute('role')).toBe('alert')
  expect(error.dataset.tone).toBe('error')

  expect(override.getAttribute('role')).toBe('note')
})

test('Alert applies semantic M3E tokens across all tones and tonal/outline variants', async ({
  onTestFinished,
}) => {
  const tones: readonly AlertTone[] = [
    'neutral',
    'info',
    'warning',
    'error',
    'success',
  ]

  const container = mount(
    <div>
      {tones.map((tone) => (
        <Alert key={`tonal-${tone}`} data-test={`tonal-${tone}`} tone={tone}>
          {tone}
        </Alert>
      ))}
      {tones.map((tone) => (
        <Alert
          key={`outline-${tone}`}
          data-test={`outline-${tone}`}
          tone={tone}
          variant="outline"
        >
          {tone}
        </Alert>
      ))}
    </div>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="outline-success"]'))
    .not.toBeNull()

  expect(
    container.querySelector('[data-test="tonal-neutral"]')!.className,
  ).toContain('bg-surface-container-high')
  expect(
    container.querySelector('[data-test="tonal-info"]')!.className,
  ).toContain('bg-secondary-container')
  expect(
    container.querySelector('[data-test="tonal-warning"]')!.className,
  ).toContain('bg-tertiary-container')
  expect(
    container.querySelector('[data-test="tonal-error"]')!.className,
  ).toContain('bg-error-container')
  expect(
    container.querySelector('[data-test="tonal-success"]')!.className,
  ).toContain('bg-primary-container')

  expect(
    container.querySelector('[data-test="outline-neutral"]')!.className,
  ).toContain('border-outline-variant')
  expect(
    container.querySelector('[data-test="outline-info"]')!.className,
  ).toContain('border-secondary/50')
  expect(
    container.querySelector('[data-test="outline-warning"]')!.className,
  ).toContain('border-tertiary/50')
  expect(
    container.querySelector('[data-test="outline-error"]')!.className,
  ).toContain('border-error/60')
  expect(
    container.querySelector('[data-test="outline-success"]')!.className,
  ).toContain('border-primary/50')
})

test('Alert renders icon convenience prop and compound sub-parts with data-slot contracts', async ({
  onTestFinished,
}) => {
  const container = mount(
    <div>
      <Alert
        data-test="with-prop-icon"
        tone="warning"
        icon={<span data-test="prop-glyph">!</span>}
      >
        <AlertContent>
          <AlertTitle>DNS Fallback</AlertTitle>
          <AlertDescription>Using secondary servers.</AlertDescription>
        </AlertContent>
        <AlertAction>
          <button type="button">Inspect</button>
        </AlertAction>
      </Alert>

      <Alert data-test="with-compound-icon" tone="error" variant="outline">
        <AlertIcon>
          <span data-test="compound-glyph">x</span>
        </AlertIcon>
        <AlertContent>
          <AlertTitle>Connection Refused</AlertTitle>
          <AlertDescription>Check local socket permissions.</AlertDescription>
        </AlertContent>
      </Alert>
    </div>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="with-compound-icon"]'))
    .not.toBeNull()

  const propAlert = container.querySelector<HTMLElement>(
    '[data-test="with-prop-icon"]',
  )!
  const propIcon = propAlert.querySelector<HTMLElement>(
    '[data-slot="alert-icon"]',
  )!
  expect(propIcon.getAttribute('aria-hidden')).toBe('true')
  expect(propIcon.querySelector('[data-test="prop-glyph"]')).not.toBeNull()
  expect(propAlert.querySelector('[data-slot="alert-content"]')).not.toBeNull()
  expect(
    propAlert.querySelector('[data-slot="alert-title"]')?.textContent,
  ).toBe('DNS Fallback')
  expect(
    propAlert.querySelector('[data-slot="alert-description"]')?.textContent,
  ).toBe('Using secondary servers.')
  expect(propAlert.querySelector('[data-slot="alert-action"]')).not.toBeNull()

  const compoundAlert = container.querySelector<HTMLElement>(
    '[data-test="with-compound-icon"]',
  )!
  const compoundIcon = compoundAlert.querySelector<HTMLElement>(
    '[data-slot="alert-icon"]',
  )!
  const compoundTitle = compoundAlert.querySelector<HTMLElement>(
    '[data-slot="alert-title"]',
  )!
  expect(compoundIcon.className).toContain('text-error')
  expect(compoundTitle.className).toContain('text-error')
})
