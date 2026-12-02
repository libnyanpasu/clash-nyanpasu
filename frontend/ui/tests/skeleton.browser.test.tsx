import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { Skeleton } from '@nyanpasu/ui/skeleton'

test('Skeleton renders semantic surface-container-highest variants with aria-hidden and pulse', async () => {
  const { container } = await render(
    <div>
      <Skeleton variant="text" className="w-40" />
      <Skeleton variant="circular" />
      <Skeleton variant="rectangular" />
      <Skeleton variant="rounded" />
    </div>,
  )

  const items = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="skeleton"]'),
  )
  expect(items).toHaveLength(4)

  for (const item of items) {
    expect(item.getAttribute('aria-hidden')).toBe('true')
    expect(item.className).toContain('bg-surface-container-highest')
    expect(item.className).toContain('motion-safe:animate-pulse')
  }

  expect(items[0].dataset.variant).toBe('text')
  expect(items[0].className).toContain('rounded-extra-small')
  expect(items[0].className).toContain('w-40')

  expect(items[1].dataset.variant).toBe('circular')
  expect(items[1].className).toContain('rounded-full')

  expect(items[2].dataset.variant).toBe('rectangular')
  expect(items[2].className).toContain('rounded-none')

  expect(items[3].dataset.variant).toBe('rounded')
  expect(items[3].className).toContain('rounded-large')
})
