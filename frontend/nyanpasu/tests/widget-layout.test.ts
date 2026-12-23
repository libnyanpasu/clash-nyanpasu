import { expect, test } from 'vitest'
import {
  LEGACY_TRAFFIC_DOWN_ID,
  LEGACY_TRAFFIC_UP_ID,
  WidgetId,
} from '@/components/widgets/widget-config'
import { normalizeDashboardItems } from '@/components/widgets/widget-layout'

test('old layouts omit removed widgets, migrate retired traffic types, and preserve instance identity', () => {
  const geometry = { x: 0, y: 0, w: 4, h: 3 }
  const retained = {
    ...geometry,
    id: 'quota-instance',
    type: WidgetId.SubscriptionQuota,
  }

  expect(
    normalizeDashboardItems([
      { ...geometry, id: 'profile', type: 'profile-shortcuts' },
      { ...geometry, id: 'health', type: 'configuration-health' },
      { ...geometry, id: 'unknown', type: 'future-widget' },
      { ...geometry, id: LEGACY_TRAFFIC_DOWN_ID, type: LEGACY_TRAFFIC_DOWN_ID },
      { ...geometry, id: 'custom-up', type: LEGACY_TRAFFIC_UP_ID },
      retained,
      { ...geometry, id: WidgetId.Memory },
    ]),
  ).toEqual([
    { ...geometry, id: LEGACY_TRAFFIC_DOWN_ID, type: WidgetId.Traffic },
    { ...geometry, id: 'custom-up', type: WidgetId.Traffic },
    retained,
    { ...geometry, id: WidgetId.Memory, type: WidgetId.Memory },
  ])
})
