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
  ItemAction,
  ItemContent,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { mutations, queries } from '@/services/rpc'
import { useLockFn } from '@nyanpasu/hooks'
import { invokeMutation } from '@nyanpasu/query'
import { useQuery } from '@tanstack/react-query'

function formatStorageValue(value: string) {
  try {
    const parsed = JSON.parse(value)

    return JSON.stringify(
      typeof parsed === 'string' ? JSON.parse(parsed) : parsed,
      null,
      2,
    )
  } catch {
    return value
  }
}

export default function KVStorage() {
  const storageQuery = queries.getAllStorageItems()
  const clearStorage = mutations.clearStorage()
  const removeStorageItem = mutations.removeStorageItem()
  const query = useQuery(storageQuery)

  const handleClearAllTask = useLockFn(async () => {
    await invokeMutation(clearStorage)
    await query.refetch()
  })

  const handleRemoveItem = useLockFn(async (key: string) => {
    await invokeMutation(removeStorageItem, { key })
    await query.refetch()
  })

  return (
    <ItemSection>
      <ItemSectionHeader>
        <ItemSectionTitle>KV Storage</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <Item>
          <ItemContent>
            <ItemTitle>Total Items</ItemTitle>
          </ItemContent>

          <ItemTrailing className="select-text">
            {query.isLoading ? 'Loading...' : query.data?.length}
          </ItemTrailing>
        </Item>

        {query.data?.map((storage) => (
          <Item key={storage.key}>
            <ItemContent>
              <ItemTitle className="select-text">Key: {storage.key}</ItemTitle>
            </ItemContent>

            <ItemTrailing>
              <Button
                variant="stroked"
                onClick={() => handleRemoveItem(storage.key)}
              >
                Delete
              </Button>

              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="stroked">Detail</Button>
                </DialogTrigger>

                <DialogContent surfaceClassName="min-w-96 max-w-[calc(100vw-2rem)]">
                  <DialogHeader>
                    <DialogTitle>Storage Detail</DialogTitle>
                  </DialogHeader>

                  <DialogBody className="p-0">
                    <ScrollArea
                      className="max-h-[70vh] max-w-[80vw]"
                      scrollbars="both"
                      fade="vertical"
                    >
                      <pre className="px-4 py-2 font-mono text-wrap select-text">
                        {formatStorageValue(storage.value)}
                      </pre>
                    </ScrollArea>
                  </DialogBody>

                  <DialogFooter>
                    <DialogClose>{m.common_close()}</DialogClose>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </ItemTrailing>
          </Item>
        ))}

        <ItemAction
          title="Clear All Web Storage"
          destructive
          showChevron={false}
          onClick={handleClearAllTask}
        />
      </ItemGroup>
    </ItemSection>
  )
}
