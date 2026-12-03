import { ItemSwitch } from '@nyanpasu/ui/item-group'
import { useMockTrafficSetting } from '@/hooks/use-mock-traffic'

export default function MockTrafficSwitch() {
  const [enabled, setEnabled] = useMockTrafficSetting()

  return (
    <ItemSwitch
      title="Mock Traffic"
      description="Show generated usage on the traffic page, including the map and its location bases, instead of the recorded traffic."
      checked={enabled}
      onCheckedChange={setEnabled}
    />
  )
}
