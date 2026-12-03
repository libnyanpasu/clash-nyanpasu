import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { describe, expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ShapeToggle } from '@nyanpasu/ui/shape-toggle'

describe('ShapeToggle', () => {
  test('spins the outer MaterialShape while keeping the inner icon upright and settles smoothly when loading stops', async () => {
    const { container, rerender } = await render(
      <div className="h-36 w-44">
        <ShapeToggle
          active={false}
          loading
          icon={<span data-testid="toggle-icon">I</span>}
          label="System Proxy"
        />
      </div>,
    )

    const toggle = page.getByRole('switch', { name: 'System Proxy' })
    await expect.element(toggle).toHaveAttribute('aria-busy', 'true')
    await expect.element(toggle).toBeDisabled()

    const shape = container.querySelector<HTMLElement>(
      '[data-slot="material-shape"]',
    )!
    const icon = container.querySelector<HTMLElement>(
      '[data-testid="toggle-icon"]',
    )!

    expect(shape.getAttribute('data-spinning')).toBe('true')
    expect(
      container.querySelector('[data-slot="loading-indicator"]'),
    ).toBeNull()
    expect(icon.textContent).toBe('I')

    await expect.poll(() => getComputedStyle(shape).transform).not.toBe('none')

    const firstTransform = getComputedStyle(shape).transform
    await expect
      .poll(() => getComputedStyle(shape).transform)
      .not.toBe(firstTransform)
    expect(getComputedStyle(icon).transform).toBe('none')

    await rerender(
      <div className="h-36 w-44">
        <ShapeToggle
          active
          loading={false}
          icon={<span data-testid="toggle-icon">I</span>}
          label="System Proxy"
        />
      </div>,
    )

    await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
    expect(shape.getAttribute('data-spinning')).toBeNull()

    await expect
      .poll(
        () => {
          const value = getComputedStyle(shape).transform
          return value === 'none' || value === 'matrix(1, 0, 0, 1, 0, 0)'
        },
        { timeout: 2000 },
      )
      .toBe(true)
  })

  test('reveals the spinning MaterialShape emblem in elastic mode during loading', async () => {
    const { container } = await render(
      <div className="h-36 w-44">
        <ShapeToggle
          elastic
          active={false}
          loading
          icon={<span>I</span>}
          label="TUN"
        />
      </div>,
    )

    const shape = container.querySelector<HTMLElement>(
      '[data-slot="material-shape"]',
    )!
    expect(getComputedStyle(shape).opacity).toBe('1')
    expect(shape.getAttribute('data-spinning')).toBe('true')
  })
})
