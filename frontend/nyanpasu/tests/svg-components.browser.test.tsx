/// <reference types="unplugin-icons/types/react" />
import { createRef } from 'react'
import CloseIcon from 'virtual:icons/material-symbols/close-rounded'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import PartyHat from '@/assets/image/easter-eggs/party-hat.svg?react'
import Logo from '@/assets/image/logo.svg?react'

test('the logo and accessory retain their SVG styles and clipping', async () => {
  const view = await render(
    <>
      <Logo className="logo" width={84} />
      <PartyHat aria-hidden />
    </>,
  )
  const [logo, hat] = view.container.querySelectorAll('svg')

  expect(logo.classList).toContain('logo')
  expect(logo.getAttribute('width')).toBe('84')
  expect(logo.getAttribute('viewBox')).toBe('0 0 420 490')
  expect(logo.querySelector('style')?.textContent).toContain('#element')
  expect(logo.querySelector('#element')?.getAttribute('fill-rule')).toBe(
    'evenodd',
  )
  expect(hat.getAttribute('aria-hidden')).toBe('true')
  expect(hat.querySelector('g')?.getAttribute('clip-path')).toBe(
    'url(#party-hat-cone)',
  )
  expect(hat.querySelector('g')?.getAttribute('stroke-linecap')).toBe('round')
})

// Use the virtual:icons spelling to exercise the real compiler while other
// tests keep their lightweight ~icons stub.
test('an Iconify component forwards SVG props, its ref and title', async () => {
  const ref = createRef<SVGSVGElement>()
  const view = await render(
    <CloseIcon ref={ref} width={32} title="Close" aria-label="Close" />,
  )
  const svg = view.container.querySelector('svg')

  expect(ref.current).toBe(svg)
  expect(svg?.getAttribute('width')).toBe('32')
  expect(svg?.getAttribute('aria-label')).toBe('Close')
  expect(svg?.querySelector('title')?.textContent).toBe('Close')
  expect(svg?.querySelector('path')?.getAttribute('fill')).toBe('currentColor')
})
