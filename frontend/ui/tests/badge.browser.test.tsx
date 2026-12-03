import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { Badge, BadgeDot, type BadgeVariant } from '@nyanpasu/ui/badge'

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

test('Badge renders semantic M3E variants, sizes, and shapes with data-slot contract', async ({
  onTestFinished,
}) => {
  const variants: readonly BadgeVariant[] = [
    'neutral',
    'primary',
    'secondary',
    'tertiary',
    'error',
    'outline',
  ]

  const container = mount(
    <div>
      {variants.map((variant) => (
        <Badge key={variant} data-test={`badge-${variant}`} variant={variant}>
          {variant}
        </Badge>
      ))}
      <Badge
        data-test="compact-rounded"
        variant="secondary"
        size="sm"
        shape="rounded"
      >
        YAML
      </Badge>
      <Badge data-test="count-pill" variant="error" size="count">
        99+
      </Badge>
      <Badge data-test="dot-size" variant="primary" size="dot" />
    </div>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="dot-size"]'))
    .not.toBeNull()

  const neutral = container.querySelector<HTMLElement>(
    '[data-test="badge-neutral"]',
  )!
  expect(neutral.dataset.slot).toBe('badge')
  expect(neutral.dataset.variant).toBe('neutral')
  expect(neutral.dataset.size).toBe('md')
  expect(neutral.dataset.shape).toBe('pill')
  expect(neutral.className).toContain('bg-surface-container-highest')
  expect(neutral.className).toContain('rounded-full')

  expect(
    container.querySelector('[data-test="badge-primary"]')!.className,
  ).toContain('bg-primary-container')
  expect(
    container.querySelector('[data-test="badge-secondary"]')!.className,
  ).toContain('bg-secondary-container')
  expect(
    container.querySelector('[data-test="badge-tertiary"]')!.className,
  ).toContain('bg-tertiary-container')
  expect(
    container.querySelector('[data-test="badge-error"]')!.className,
  ).toContain('bg-error-container')
  expect(
    container.querySelector('[data-test="badge-outline"]')!.className,
  ).toContain('border-outline-variant')

  const compactRounded = container.querySelector<HTMLElement>(
    '[data-test="compact-rounded"]',
  )!
  expect(compactRounded.dataset.size).toBe('sm')
  expect(compactRounded.dataset.shape).toBe('rounded')
  expect(compactRounded.className).toContain('rounded-small')
  expect(compactRounded.className).toContain('h-5')

  const countPill = container.querySelector<HTMLElement>(
    '[data-test="count-pill"]',
  )!
  expect(countPill.className).toContain('h-4')
  expect(countPill.className).toContain('tabular-nums')
  expect(countPill.className).toContain('bg-error')
  expect(countPill.className).toContain('text-on-error')

  const dotSize = container.querySelector<HTMLElement>(
    '[data-test="dot-size"]',
  )!
  expect(dotSize.className).toContain('size-1.5')
  expect(dotSize.className).toContain('bg-primary')
  expect(dotSize.getAttribute('aria-hidden')).toBe('true')
})

test('BadgeDot renders 6px status indicator and respects decorative vs labeled semantics', async ({
  onTestFinished,
}) => {
  const container = mount(
    <div>
      <BadgeDot data-test="decorative-dot" />
      <BadgeDot
        data-test="labeled-dot"
        variant="primary"
        role="img"
        aria-label="Online"
      />
    </div>,
    onTestFinished,
  )

  await expect
    .poll(() => container.querySelector('[data-test="labeled-dot"]'))
    .not.toBeNull()

  const decorative = container.querySelector<HTMLElement>(
    '[data-test="decorative-dot"]',
  )!
  expect(decorative.dataset.slot).toBe('badge-dot')
  expect(decorative.dataset.variant).toBe('error')
  expect(decorative.className).toContain('size-1.5')
  expect(decorative.className).toContain('bg-error')
  expect(decorative.getAttribute('aria-hidden')).toBe('true')

  const labeled = container.querySelector<HTMLElement>(
    '[data-test="labeled-dot"]',
  )!
  expect(labeled.dataset.variant).toBe('primary')
  expect(labeled.className).toContain('bg-primary')
  expect(labeled.getAttribute('aria-hidden')).toBeNull()
  expect(labeled.getAttribute('aria-label')).toBe('Online')
})
