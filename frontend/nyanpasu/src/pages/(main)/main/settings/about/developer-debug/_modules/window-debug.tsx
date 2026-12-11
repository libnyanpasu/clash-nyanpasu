import { useState } from 'react'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { rpc } from '@/services/rpc'
import { useLockFn } from '@nyanpasu/hooks'
import { createWindowAdapter } from '@nyanpasu/platform'

export default function WindowDebug() {
  const [currentWindow] = useState(createWindowAdapter)

  const handleCreateEditorWindow = useLockFn(async () => {
    await rpc.createEditorWindow('profile', 'test')
  })

  const handleCreateDebugTrayMenuWindow = useLockFn(async () => {
    await rpc.createDebugTrayMenuWindow()
  })

  // These controls drive native Tauri windows; no other runtime has them.
  if (!currentWindow) return null

  return (
    <ItemSection data-slot="window-debug-section">
      <ItemSectionHeader>
        <ItemSectionTitle>Window Debug Utils</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <Item data-slot="window-debug-current-label">
          <ItemContent>
            <ItemTitle>Current Window Label</ItemTitle>
          </ItemContent>

          <ItemValue className="font-mono">{currentWindow.label()}</ItemValue>
        </Item>

        <ItemAction
          title="Create Test Editor Window"
          onClick={handleCreateEditorWindow}
        />

        <ItemAction
          title="Create Persistent Tray Menu Window"
          onClick={handleCreateDebugTrayMenuWindow}
        />
      </ItemGroup>
    </ItemSection>
  )
}
