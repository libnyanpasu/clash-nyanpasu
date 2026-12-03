import { ItemSwitch } from '@nyanpasu/ui/item-group'
import { useMockConnectionsSetting } from '@/hooks/use-mock-connections'

export default function MockConnectionsSwitch() {
  const [enabled, setEnabled] = useMockConnectionsSetting()

  return (
    <ItemSwitch
      title="Mock Connections"
      description="Show generated active and closed connections on the connections page instead of the core's."
      checked={enabled}
      onCheckedChange={setEnabled}
    />
  )
}
