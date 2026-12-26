import '@/assets/styles/tailwind.css'
import { useSyncExternalStore, type ReactNode } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  BackGestureProvider,
  createBackGestureRegistry,
  type BackGestureRegistry,
} from '../src/back-gesture'
import { Drawer, DrawerContent, DrawerTitle } from '../src/drawer'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../src/dropdown-menu'
import { Modal, ModalContent, ModalTitle, ModalTrigger } from '../src/modal'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../src/select'

function HasLayer({ registry }: { registry: BackGestureRegistry }) {
  const top = useSyncExternalStore(registry.subscribe, registry.top)

  return <output data-testid="has-layer">{String(Boolean(top))}</output>
}

async function mount(children: ReactNode) {
  const registry = createBackGestureRegistry()

  await render(
    <BackGestureProvider registry={registry}>
      <HasLayer registry={registry} />
      {children}
    </BackGestureProvider>,
  )

  return registry
}

const hasLayer = () => page.getByTestId('has-layer')

const element = (slot: string) =>
  document.querySelector<HTMLElement>(`[data-slot=${slot}]`)

const dialogScale = () => {
  const dialog = element('modal-content')

  return dialog ? getComputedStyle(dialog).scale : 'closed'
}

const drawerOffset = () => {
  const drawer = element('drawer-content')

  return drawer
    ? new DOMMatrix(getComputedStyle(drawer).transform).m42
    : Number.POSITIVE_INFINITY
}

function Dialog({ dismissible }: { dismissible?: boolean }) {
  return (
    <Modal>
      <ModalTrigger>Open dialog</ModalTrigger>
      <ModalContent dismissible={dismissible}>
        <ModalTitle>Dialog</ModalTitle>
      </ModalContent>
    </Modal>
  )
}

test('the registry reports the latest layer and notifies on changes', () => {
  const registry = createBackGestureRegistry()
  const first = {}
  const second = {}
  let changes = 0
  const unsubscribe = registry.subscribe(() => changes++)

  const removeFirst = registry.register(first)
  const removeSecond = registry.register(second)
  expect(registry.top()).toBe(second)

  removeFirst()
  removeFirst()
  expect(registry.top()).toBe(second)

  removeSecond()
  expect(registry.top()).toBeUndefined()
  expect(changes).toBe(4)

  unsubscribe()
  registry.register(first)
  expect(changes).toBe(4)
})

test('the dialog follows the gesture, returns on cancel and closes on commit', async () => {
  const registry = await mount(<Dialog />)
  await expect.element(hasLayer()).toHaveTextContent('false')

  await page.getByRole('button', { name: 'Open dialog' }).click()
  await expect.element(hasLayer()).toHaveTextContent('true')

  registry.top()?.progress?.(1)
  expect(Number(dialogScale())).toBeCloseTo(0.9)

  registry.top()?.cancel?.()
  await expect.poll(dialogScale).toBe('none')
  await expect.element(page.getByRole('dialog')).toBeVisible()

  registry.top()?.progress?.(0.5)
  const layer = registry.top()
  await userEvent.keyboard('{Escape}')
  layer?.commit?.(true)

  await expect.element(hasLayer()).toHaveTextContent('false')
  await expect.poll(() => element('modal-content')).toBeNull()
})

test('a non-dismissible dialog returns to rest after commit', async () => {
  const registry = await mount(<Dialog dismissible={false} />)
  await page.getByRole('button', { name: 'Open dialog' }).click()
  await expect.element(hasLayer()).toHaveTextContent('true')

  registry.top()?.progress?.(1)
  await userEvent.keyboard('{Escape}')
  registry.top()?.commit?.(true)

  await expect.poll(dialogScale).toBe('none')
  await expect.element(page.getByRole('dialog')).toBeVisible()
  await expect.element(hasLayer()).toHaveTextContent('true')
})

test('the drawer follows the gesture, returns on cancel and closes on commit', async () => {
  const registry = await mount(
    <Drawer defaultOpen>
      <DrawerContent aria-describedby={undefined} style={{ height: 200 }}>
        <DrawerTitle>Drawer</DrawerTitle>
      </DrawerContent>
    </Drawer>,
  )
  await expect.element(hasLayer()).toHaveTextContent('true')
  await expect.poll(drawerOffset).toBeCloseTo(0, 0)

  registry.top()?.progress?.(1)
  await expect.poll(drawerOffset).toBeCloseTo(30, 0)

  registry.top()?.cancel?.()
  await expect.poll(drawerOffset).toBeCloseTo(0, 0)
  await expect.element(page.getByRole('dialog')).toBeVisible()

  registry.top()?.progress?.(1)
  const layer = registry.top()
  await userEvent.keyboard('{Escape}')
  layer?.commit?.(true)

  await expect.element(hasLayer()).toHaveTextContent('false')
  await expect.poll(() => element('drawer-content')).toBeNull()
})

test('a dropdown menu is registered only while open', async () => {
  const registry = await mount(
    <DropdownMenu>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Item</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  await expect.element(hasLayer()).toHaveTextContent('false')

  await page.getByRole('button', { name: 'Open menu' }).click()
  await expect.element(hasLayer()).toHaveTextContent('true')
  expect(registry.top()?.progress).toBeUndefined()

  await userEvent.keyboard('{Escape}')
  await expect.element(hasLayer()).toHaveTextContent('false')
})

test('a select is registered only while open', async () => {
  await mount(
    <Select defaultValue="one">
      <SelectTrigger aria-label="Choice">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="one">One</SelectItem>
      </SelectContent>
    </Select>,
  )
  await expect.element(hasLayer()).toHaveTextContent('false')

  await page.getByRole('combobox', { name: 'Choice' }).click()
  await expect.element(hasLayer()).toHaveTextContent('true')

  await userEvent.keyboard('{Escape}')
  await expect.element(hasLayer()).toHaveTextContent('false')
})
