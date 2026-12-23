import '@/assets/styles/tailwind.css'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DndGridProvider } from '@nyanpasu/ui/dnd-grid'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { WidgetGridHost } from '@/components/widgets/core'
import {
  DashboardProvider,
  useDashboardContext,
} from '@/components/widgets/provider'
import '@/components/widgets/registry'
import {
  getDefaultWidgetConfig,
  getWidgetConfig,
  LEGACY_TRAFFIC_DOWN_ID,
  LEGACY_TRAFFIC_UP_ID,
  WidgetId,
  type WidgetConfig,
  type WidgetConfigStorage,
} from '@/components/widgets/widget-config'
import { WidgetConfigControl } from '@/components/widgets/widget-config-control'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { DndContext } from '@dnd-kit/core'
import { KvStorageProvider, RpcProvider } from '@nyanpasu/query/provider'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const backend = vi.hoisted(() => ({
  value: null as string | null,
  revision: 0,
}))

vi.mock('@/services/rpc', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/services/rpc')>()

  return {
    ...original,
    rpc: {
      ...original.rpc,
      getStorageItem: async () => ({
        value: backend.value,
        revision: backend.revision,
      }),
      setStorageItem: async (_key: string, value: string) => {
        backend.value = value
        backend.revision += 1
        return backend.revision
      },
      listenResync: () => () => {},
      events: {
        ...original.rpc.events,
        storageValueChangedEvent: { listen: async () => () => {} },
        storageResyncEvent: { listen: async () => () => {} },
      },
    },
  }
})

vi.mock('@nyanpasu/query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@nyanpasu/query')>()

  return {
    ...original,
    useClashTraffic: () => ({
      data: [
        { down: 512_000, up: 128_000 },
        { down: 1_024_000, up: 256_000 },
      ],
    }),
    useClashConnections: () => ({
      data: [{ downloadTotal: 10_485_760, uploadTotal: 2_097_152 }],
    }),
  }
})

beforeEach(() => {
  localStorage.clear()
  backend.value = null
  backend.revision = 0
})

function TrafficScene({
  id,
  width,
  height,
}: {
  id: string
  width: number
  height: number
}) {
  const { configs, saveConfig, isEditing, setIsEditing } = useDashboardContext()
  const config = getWidgetConfig(configs, id, WidgetId.Traffic)

  return (
    <DndGridProvider
      value={{
        displayItems: [{ id, x: 0, y: 0, w: 3, h: 2 }],
        getItemRect: () => ({ left: 24, top: 24, width, height }),
        dropInfoMap: {},
        activeItemId: null,
        resizingItemId: null,
        disabled: !isEditing,
        sourceOnly: false,
        dragIdPrefix: '',
        isOverlay: false,
        constraintsMapRef: { current: {} },
        onResizeStart: () => {},
        onResizeMove: () => {},
        onResizeEnd: () => {},
      }}
    >
      <div style={{ position: 'relative', width, height }}>
        <WidgetGridHost
          item={{ id, type: WidgetId.Traffic, x: 0, y: 0, w: 3, h: 2 }}
          config={config}
          isEditing={isEditing}
          updateConfig={(patch) =>
            saveConfig(id, { ...config, ...patch } as WidgetConfig)
          }
          resetConfig={() =>
            saveConfig(id, getDefaultWidgetConfig(id, WidgetId.Traffic))
          }
          enterEditMode={() => setIsEditing(true)}
        >
          <WidgetConfigControl
            id={id}
            type={WidgetId.Traffic}
            isActive={isEditing}
          />
        </WidgetGridHost>
      </div>
    </DndGridProvider>
  )
}

function mount(
  onTestFinished: (fn: () => void) => void,
  id: string,
  { width = 260, height = 160 } = {},
) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const controls = {
    editing: (_value: boolean) => {},
    loading: true,
  }

  const Wrapper = () => {
    const { setIsEditing, configLoading } = useDashboardContext()
    controls.editing = setIsEditing
    controls.loading = configLoading

    return <TrafficScene id={id} width={width} height={height} />
  }

  root.render(
    <RpcProvider rpc={rpc}>
      <QueryClientProvider client={new QueryClient()}>
        <KvStorageProvider>
          <DashboardProvider>
            <TooltipProvider>
              <DndContext>
                <Wrapper />
              </DndContext>
            </TooltipProvider>
          </DashboardProvider>
        </KvStorageProvider>
      </QueryClientProvider>
    </RpcProvider>,
  )

  onTestFinished(() => {
    root.unmount()
    container.remove()
  })

  return { container, controls }
}

const saved = () => JSON.parse(backend.value!) as WidgetConfigStorage

test('preset traffic-down and traffic-up IDs default to separate single-direction widgets', async ({
  onTestFinished,
}) => {
  const down = mount(onTestFinished, LEGACY_TRAFFIC_DOWN_ID)
  await expect.poll(() => down.controls.loading).toBe(false)
  await expect
    .element(
      page.getByText(m.dashboard_widget_traffic_download(), { exact: true }),
    )
    .toBeVisible()
  expect(
    down.container.querySelector('[data-slot="widget-traffic-dual"]'),
  ).toBeNull()

  const up = mount(onTestFinished, LEGACY_TRAFFIC_UP_ID)
  await expect.poll(() => up.controls.loading).toBe(false)
  await expect
    .element(
      page
        .getByRole('banner')
        .getByText(m.dashboard_widget_traffic_upload(), { exact: true }),
    )
    .toBeVisible()
  expect(
    up.container.querySelector('[data-slot="widget-traffic-dual"]'),
  ).toBeNull()
})

test('unified traffic widget switches mode and layout via config menu and resets cleanly', async ({
  onTestFinished,
}) => {
  const { container, controls } = mount(onTestFinished, 'traffic-unified', {
    width: 300,
    height: 150,
  })
  await expect.poll(() => controls.loading).toBe(false)

  await expect
    .element(page.getByText(m.dashboard_widget_traffic(), { exact: true }))
    .toBeVisible()
  expect(
    container.querySelectorAll('[data-slot="widget-traffic-entry"]'),
  ).toHaveLength(2)
  await expect
    .poll(() =>
      container.querySelector('svg path.secondary-line[d]:not([d=""])'),
    )
    .not.toBeNull()

  // Wide container in auto mode resolves to horizontal.
  expect(
    container
      .querySelector('[data-slot="widget-traffic-dual"]')
      ?.getAttribute('data-layout'),
  ).toBe('horizontal')

  controls.editing(true)
  await page
    .getByRole('button', { name: m.dashboard_widget_config_title() })
    .click()
  const dialog = page.getByRole('dialog')
  await expect.element(dialog).toBeVisible()

  // Switch layout to vertical.
  await dialog
    .getByRole('combobox', { name: m.dashboard_widget_traffic_config_layout() })
    .click()
  await page
    .getByRole('option', {
      name: m.dashboard_widget_traffic_config_layout_vertical(),
    })
    .click()
  await expect
    .poll(() =>
      container
        .querySelector('[data-slot="widget-traffic-dual"]')
        ?.getAttribute('data-layout'),
    )
    .toBe('vertical')
  expect(saved().byInstance['traffic-unified']).toMatchObject({
    mode: 'both',
    layout: 'vertical',
  })

  // Switch mode to upload: single-direction view appears and layout select disables.
  await dialog
    .getByRole('combobox', { name: m.dashboard_widget_traffic_config_mode() })
    .click()
  await page
    .getByRole('option', { name: m.dashboard_widget_traffic_upload() })
    .click()
  await expect
    .element(
      page
        .getByRole('banner')
        .getByText(m.dashboard_widget_traffic_upload(), { exact: true }),
    )
    .toBeVisible()
  expect(
    container.querySelector('[data-slot="widget-traffic-dual"]'),
  ).toBeNull()
  await expect
    .element(
      dialog.getByRole('combobox', {
        name: m.dashboard_widget_traffic_config_layout(),
      }),
    )
    .toBeDisabled()

  // Reset returns to both/auto.
  await userEvent.click(
    dialog.getByRole('button', { name: m.dashboard_widget_config_reset() }),
  )
  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="widget-traffic-entry"]').length,
    )
    .toBe(2)
  expect(saved().byInstance['traffic-unified']).toMatchObject({
    mode: 'both',
    layout: 'auto',
  })
})
