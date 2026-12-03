import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { rpc } from '@/services/rpc'
import { useLockFn } from '@nyanpasu/hooks'

export default function CrashSimulation() {
  const handleMainThread = useLockFn(async () => {
    await rpc.simulateCrash(true)
  })

  const handleBackgroundThread = useLockFn(async () => {
    await rpc.simulateCrash(false)
  })

  return (
    <ItemSection data-slot="crash-simulation-section">
      <ItemSectionHeader>
        <ItemSectionTitle>Crash Simulation</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        Panics the backend, which closes the app and opens the crash reporter.
        The main thread and a background thread take different exit paths in the
        panic hook.
      </ItemSectionDescription>

      <ItemGroup>
        <ItemAction
          destructive
          title="Panic on main thread"
          onClick={handleMainThread}
        />

        <ItemAction
          destructive
          title="Panic on background thread"
          onClick={handleBackgroundThread}
        />
      </ItemGroup>
    </ItemSection>
  )
}
