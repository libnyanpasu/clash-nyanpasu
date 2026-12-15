import { useState } from 'react'
import {
  AdaptiveDialog,
  AdaptiveDialogBody,
  AdaptiveDialogClose,
  AdaptiveDialogContent,
  AdaptiveDialogDescription,
  AdaptiveDialogFooter,
  AdaptiveDialogHeader,
  AdaptiveDialogTitle,
} from '@nyanpasu/ui/adaptive-dialog'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import type { ClashProxiesQueryProxyItem } from '@nyanpasu/query'
import type { DelayHistory as DelayHistorySample } from '@nyanpasu/rpc/types'
import { ProxyNodeInspectorContent } from './proxy-node-inspector-content'

export type ProxyNodeInspectorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onExitComplete?: () => void
  nodeName: string | null
  proxy?: ClashProxiesQueryProxyItem
  delay?: number
  history?: DelayHistorySample[]
  leaf?: string
  onDelayTest?: (proxy: ClashProxiesQueryProxyItem) => Promise<void> | void
}

/**
 * Controlled dialog container for inspecting a proxy node's runtime metadata,
 * protocol parameters, entry network resolution, and diagnostics.
 */
export function ProxyNodeInspectorDialog({
  open,
  onOpenChange,
  onExitComplete,
  nodeName,
  proxy,
  delay,
  history,
  leaf,
  onDelayTest,
}: ProxyNodeInspectorDialogProps) {
  const [hideAddresses, setHideAddresses] = useState(false)

  const displayTitle = proxy?.name ?? nodeName ?? ''

  return (
    <AdaptiveDialog open={open} onOpenChange={onOpenChange}>
      <AdaptiveDialogContent
        size="lg"
        divider
        onExitComplete={onExitComplete}
        data-slot="node-inspector-dialog"
      >
        <AdaptiveDialogHeader>
          <AdaptiveDialogTitle className="truncate">
            {displayTitle}
          </AdaptiveDialogTitle>

          <AdaptiveDialogDescription>
            {m.proxies_node_inspector_title()}
          </AdaptiveDialogDescription>
        </AdaptiveDialogHeader>

        <AdaptiveDialogBody className="min-h-0 flex-1 overflow-hidden p-0">
          <ScrollArea className="max-h-[65vh] min-h-0 flex-1 select-text">
            {nodeName && (
              <ProxyNodeInspectorContent
                nodeName={nodeName}
                proxy={proxy}
                delay={delay}
                history={history}
                leaf={leaf}
                onDelayTest={onDelayTest}
                hideAddresses={hideAddresses}
                onToggleHideAddresses={() =>
                  setHideAddresses((previous) => !previous)
                }
                className="pr-2"
              />
            )}
          </ScrollArea>
        </AdaptiveDialogBody>

        <AdaptiveDialogFooter>
          <AdaptiveDialogClose variant="tonal">
            {m.proxies_node_inspector_close()}
          </AdaptiveDialogClose>
        </AdaptiveDialogFooter>
      </AdaptiveDialogContent>
    </AdaptiveDialog>
  )
}
