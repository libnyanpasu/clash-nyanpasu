import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { Button } from '@nyanpasu/ui/button'
import {
  FloatingToolbar,
  FloatingToolbarButton,
  FloatingToolbarContainer,
  FloatingToolbarSeparator,
} from '@nyanpasu/ui/floating-toolbar'

test('FloatingToolbar provides toolbar semantics, roving arrow navigation, toggle active state, and separator orientation', async () => {
  const onSearch = vi.fn()

  function Example() {
    const [filterOn, setFilterOn] = useState(false)

    return (
      <FloatingToolbarContainer>
        <FloatingToolbar
          aria-label="Workspace actions"
          variant="standard"
          surface="glass"
        >
          <FloatingToolbarButton icon aria-label="Search" onClick={onSearch}>
            S
          </FloatingToolbarButton>
          <FloatingToolbarButton
            icon
            active={filterOn}
            aria-label="Filter"
            onClick={() => setFilterOn((prev) => !prev)}
          >
            F
          </FloatingToolbarButton>
          <FloatingToolbarSeparator />
          <FloatingToolbarButton icon aria-label="Sort">
            O
          </FloatingToolbarButton>
        </FloatingToolbar>
        <Button variant="fab" icon aria-label="Add">
          +
        </Button>
      </FloatingToolbarContainer>
    )
  }

  await render(<Example />)

  const toolbar = page.getByRole('toolbar', { name: 'Workspace actions' })
  await expect.element(toolbar).toHaveAttribute('data-slot', 'floating-toolbar')
  await expect
    .element(toolbar)
    .toHaveAttribute('aria-orientation', 'horizontal')
  expect(toolbar.element().className).toContain('rounded-full')
  expect(toolbar.element().className).toContain('shadow-lg')

  const separator = document.querySelector(
    '[data-slot="floating-toolbar-separator"]',
  )
  expect(separator).not.toBeNull()
  expect(separator?.getAttribute('aria-orientation')).toBe('vertical')

  const searchBtn = page.getByRole('button', { name: 'Search' })
  const filterBtn = page.getByRole('button', { name: 'Filter' })
  const sortBtn = page.getByRole('button', { name: 'Sort' })

  // Action button does not carry aria-pressed; toggle button does
  await expect.element(searchBtn).not.toHaveAttribute('aria-pressed')
  await expect.element(filterBtn).toHaveAttribute('aria-pressed', 'false')

  await userEvent.click(searchBtn)
  expect(onSearch).toHaveBeenCalledTimes(1)

  await userEvent.click(filterBtn)
  await expect.element(filterBtn).toHaveAttribute('aria-pressed', 'true')

  // ArrowRight moves focus across the separator to Sort
  filterBtn.element().focus()
  await userEvent.keyboard('{ArrowRight}')
  expect(document.activeElement).toBe(sortBtn.element())
})

test('FloatingToolbar supports vibrant variant and vertical orientation', async () => {
  await render(
    <FloatingToolbar
      aria-label="Vertical tools"
      variant="vibrant"
      surface="solid"
      orientation="vertical"
    >
      <FloatingToolbarButton icon aria-label="Zoom in">
        +
      </FloatingToolbarButton>
      <FloatingToolbarSeparator />
      <FloatingToolbarButton icon aria-label="Zoom out">
        -
      </FloatingToolbarButton>
    </FloatingToolbar>,
  )

  const toolbar = page.getByRole('toolbar', { name: 'Vertical tools' })
  await expect.element(toolbar).toHaveAttribute('aria-orientation', 'vertical')
  expect(toolbar.element().className).toContain('bg-primary-container')
  expect(toolbar.element().className).toContain('text-on-primary-container')

  const separator = document.querySelector(
    '[data-slot="floating-toolbar-separator"]',
  )
  expect(separator?.getAttribute('data-orientation')).toBe('horizontal')

  const zoomIn = page.getByRole('button', { name: 'Zoom in' })
  const zoomOut = page.getByRole('button', { name: 'Zoom out' })

  zoomIn.element().focus()
  await userEvent.keyboard('{ArrowDown}')
  expect(document.activeElement).toBe(zoomOut.element())
})

test('FloatingToolbarButton supports asChild without throwing', async () => {
  await render(
    <FloatingToolbar aria-label="Link actions">
      <FloatingToolbarButton asChild>
        <a href="#export">Export</a>
      </FloatingToolbarButton>
    </FloatingToolbar>,
  )

  const link = page.getByRole('link', { name: 'Export' })
  await expect.element(link).toHaveAttribute('href', '#export')
  await expect
    .element(link)
    .toHaveAttribute('data-slot', 'floating-toolbar-button')
})
