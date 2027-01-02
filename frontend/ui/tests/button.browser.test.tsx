import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { Button } from '@nyanpasu/ui/button'

test('renders tonal variant and all M3E size tiers with icon widths', async () => {
  await render(
    <div>
      <Button variant="tonal">Tonal Action</Button>
      <Button variant="tonal" disabled>
        Disabled Tonal
      </Button>
      <Button size="xs">XS</Button>
      <Button size="sm">SM</Button>
      <Button size="md">MD</Button>
      <Button size="lg">LG</Button>
      <Button size="xl">XL</Button>
      <Button size="xs" icon aria-label="XS icon">
        +
      </Button>
      <Button size="md" icon aria-label="MD icon">
        +
      </Button>
      <Button size="xl" icon aria-label="XL icon">
        +
      </Button>
      <Button variant="fab" icon aria-label="FAB icon">
        +
      </Button>
      <Button variant="glass" icon aria-label="Glass icon">
        +
      </Button>
    </div>,
  )

  const tonal = page.getByRole('button', { name: 'Tonal Action' })
  await expect.element(tonal).toHaveAttribute('data-slot', 'button')
  expect(tonal.element().className).toContain('bg-secondary-container')
  expect(tonal.element().className).toContain('text-on-secondary-container')

  const disabledTonal = page.getByRole('button', { name: 'Disabled Tonal' })
  await expect.element(disabledTonal).toBeDisabled()
  expect(disabledTonal.element().className).toContain('bg-on-surface/12')
  expect(disabledTonal.element().className).toContain('text-on-surface/38')

  expect(
    page.getByRole('button', { name: 'XS', exact: true }).element().className,
  ).toContain('h-8')
  expect(
    page.getByRole('button', { name: 'SM', exact: true }).element().className,
  ).toContain('h-10')
  expect(
    page.getByRole('button', { name: 'MD', exact: true }).element().className,
  ).toContain('h-14')
  expect(
    page.getByRole('button', { name: 'LG', exact: true }).element().className,
  ).toContain('h-24')
  expect(
    page.getByRole('button', { name: 'XL', exact: true }).element().className,
  ).toContain('h-34')

  expect(
    page.getByRole('button', { name: 'XS icon' }).element().className,
  ).toContain('w-8')
  expect(
    page.getByRole('button', { name: 'MD icon' }).element().className,
  ).toContain('w-14')
  expect(
    page.getByRole('button', { name: 'XL icon' }).element().className,
  ).toContain('w-34')
  expect(
    page.getByRole('button', { name: 'FAB icon' }).element().className,
  ).toContain('h-14')
  expect(
    page.getByRole('button', { name: 'FAB icon' }).element().className,
  ).toContain('w-14')
  expect(
    page.getByRole('button', { name: 'Glass icon' }).element().className,
  ).toContain('h-11')
  expect(
    page.getByRole('button', { name: 'Glass icon' }).element().className,
  ).toContain('w-11')
})

test('supports square resting shapes, pressed shape morphing, and toggle shape swap', async () => {
  const onToggle = vi.fn()

  function Example() {
    const [selected, setSelected] = useState(false)

    return (
      <div>
        <Button shape="square" size="sm">
          Square SM
        </Button>
        <Button shape="square" size="md">
          Square MD
        </Button>
        <Button shape="square" size="lg">
          Square LG
        </Button>
        <Button
          variant="tonal"
          shape="round"
          size="md"
          selected={selected}
          onClick={() => {
            onToggle(!selected)
            setSelected((prev) => !prev)
          }}
        >
          Toggle Shape
        </Button>
      </div>
    )
  }

  await render(<Example />)

  const squareSm = page.getByRole('button', { name: 'Square SM' }).element()
  expect(squareSm.className).toContain('rounded-medium')
  expect(squareSm.className).toContain('active:rounded-small')

  const squareMd = page.getByRole('button', { name: 'Square MD' }).element()
  expect(squareMd.className).toContain('rounded-large')
  expect(squareMd.className).toContain('active:rounded-medium')

  const squareLg = page.getByRole('button', { name: 'Square LG' }).element()
  expect(squareLg.className).toContain('rounded-extra-large')
  expect(squareLg.className).toContain('active:rounded-large')

  const toggle = page.getByRole('button', { name: 'Toggle Shape' })
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
  expect(toggle.element().className).toContain('rounded-full')

  await userEvent.click(toggle)
  expect(onToggle).toHaveBeenCalledWith(true)
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')
  expect(toggle.element().className).toContain('rounded-large')
})

test('does not shrink icon buttons inside overflowing flex rows', async () => {
  await render(
    <div className="flex w-96 items-center gap-2">
      <div className="w-full flex-auto" />
      <div className="w-full flex-auto" />
      <Button icon aria-label="Remove item">
        ×
      </Button>
    </div>,
  )

  const button = page.getByRole('button', { name: 'Remove item' }).element()
  const rect = button.getBoundingClientRect()

  expect(rect.width).toBeCloseTo(rect.height, 1)
  expect(rect.width).toBeCloseTo(40, 1)
})
