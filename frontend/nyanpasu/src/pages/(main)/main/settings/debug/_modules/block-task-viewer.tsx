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
import { useBlockTaskContext } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import {
  SettingsCard,
  SettingsCardAnimatedItem,
  SettingsCardContent,
  SettingsCardFooter,
  SettingsCardHeader,
} from '../../../_modules/settings-card'

export default function BlockTaskViewer() {
  const { tasks, clearTask } = useBlockTaskContext()

  const handleClearAllTask = useLockFn(async () => {
    Object.keys(tasks).forEach((key) => {
      clearTask(key)
    })
  })

  return (
    <SettingsCard asChild>
      <SettingsCardAnimatedItem>
        <SettingsCardHeader>Block Task Viewer</SettingsCardHeader>

        <SettingsCardContent>
          {Object.entries(tasks).map(([key, task]) => (
            <div key={key} className="flex items-center gap-2">
              <div className="flex-1">Label: {key}</div>

              <div>Status: {task.status}</div>

              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="stroked" className="h-8 min-w-0 px-3">
                    Detial
                  </Button>
                </DialogTrigger>

                <DialogContent surfaceClassName="min-w-96 max-w-[calc(100vw-2rem)]">
                  <DialogHeader>
                    <DialogTitle>Task Detail</DialogTitle>
                  </DialogHeader>

                  <DialogBody className="overflow-hidden">
                    <pre className="overflow-auto font-mono select-text">
                      {JSON.stringify(task, null, 2)}
                    </pre>
                  </DialogBody>

                  <DialogFooter>
                    <DialogClose>{m.common_close()}</DialogClose>

                    <Button onClick={() => clearTask(key)}>Clear Task</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          ))}
        </SettingsCardContent>

        <SettingsCardFooter>
          <Button onClick={handleClearAllTask}>Clear All Task</Button>
        </SettingsCardFooter>
      </SettingsCardAnimatedItem>
    </SettingsCard>
  )
}
