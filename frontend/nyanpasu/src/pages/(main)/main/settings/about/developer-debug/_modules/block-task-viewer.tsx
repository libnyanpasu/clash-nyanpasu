import { Button } from '@nyanpasu/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@nyanpasu/ui/dialog'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { useBlockTaskContext } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'

export default function BlockTaskViewer() {
  const { tasks, clearTask } = useBlockTaskContext()
  const hasTasks = Object.keys(tasks).length > 0

  const handleClearAllTask = useLockFn(async () => {
    Object.keys(tasks).forEach((key) => {
      clearTask(key)
    })
  })

  return (
    <ItemSection>
      <ItemSectionHeader>
        <ItemSectionTitle>Block Task Viewer</ItemSectionTitle>

        {hasTasks && (
          <Button variant="stroked" onClick={handleClearAllTask}>
            Clear All Task
          </Button>
        )}
      </ItemSectionHeader>

      <ItemGroup>
        {hasTasks ? (
          Object.entries(tasks).map(([key, task]) => (
            <Item key={key}>
              <ItemContent>
                <ItemTitle>Label: {key}</ItemTitle>

                <ItemDescription>Status: {task.status}</ItemDescription>
              </ItemContent>

              <ItemTrailing>
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="stroked">Detial</Button>
                  </DialogTrigger>

                  <DialogContent surfaceClassName="min-w-96 max-w-[calc(100vw-2rem)]">
                    <DialogHeader>
                      <DialogTitle>Task Detail</DialogTitle>
                    </DialogHeader>

                    <DialogBody className="p-0">
                      <ScrollArea
                        className="max-h-[70vh] max-w-[80vw]"
                        scrollbars="both"
                        fade="vertical"
                      >
                        <pre className="px-4 py-2 font-mono text-wrap select-text">
                          {JSON.stringify(task, null, 2)}
                        </pre>
                      </ScrollArea>
                    </DialogBody>

                    <DialogFooter>
                      <DialogClose>{m.common_close()}</DialogClose>

                      <Button onClick={() => clearTask(key)}>Clear Task</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </ItemTrailing>
            </Item>
          ))
        ) : (
          <Item>
            <ItemContent>
              <ItemTitle>No Block Tasks</ItemTitle>

              <ItemDescription>
                Tasks running against the block task provider will appear here.
              </ItemDescription>
            </ItemContent>
          </Item>
        )}
      </ItemGroup>
    </ItemSection>
  )
}
