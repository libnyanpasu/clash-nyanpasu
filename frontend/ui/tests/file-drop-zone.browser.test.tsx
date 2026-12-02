import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  FileDropZone,
  FileDropZoneFileSelected,
  FileDropZoneLoading,
  FileDropZonePlaceholder,
} from '@nyanpasu/ui/file-drop-zone'

test('FileDropZone extracts POSIX and Windows basenames and handles dropped files', async () => {
  const onChange = vi.fn()
  const onFileRead = vi.fn()

  const { rerender } = await render(
    <FileDropZone
      accept={['.yaml', '.yml']}
      value="C:\\Users\\alice\\profiles\\work.yaml"
      onChange={onChange}
      onFileRead={onFileRead}
    >
      <FileDropZonePlaceholder>Drop YAML file</FileDropZonePlaceholder>
      <FileDropZoneLoading>Loading...</FileDropZoneLoading>
      <FileDropZoneFileSelected />
    </FileDropZone>,
  )

  await expect.element(page.getByText('work.yaml')).toBeVisible()
  expect(
    document.querySelector('[data-slot="file-drop-zone-placeholder"]'),
  ).toBeNull()

  await rerender(
    <FileDropZone
      accept={['.yaml', '.yml']}
      value="/home/alice/profiles/home.yml"
      onChange={onChange}
      onFileRead={onFileRead}
    >
      <FileDropZonePlaceholder>Drop YAML file</FileDropZonePlaceholder>
      <FileDropZoneLoading>Loading...</FileDropZoneLoading>
      <FileDropZoneFileSelected />
    </FileDropZone>,
  )

  await expect.element(page.getByText('home.yml')).toBeVisible()

  // Clear value -> placeholder returns.
  await rerender(
    <FileDropZone
      accept={['.yaml', '.yml']}
      value={null}
      onChange={onChange}
      onFileRead={onFileRead}
    >
      <FileDropZonePlaceholder>Drop YAML file</FileDropZonePlaceholder>
      <FileDropZoneLoading>Loading...</FileDropZoneLoading>
      <FileDropZoneFileSelected />
    </FileDropZone>,
  )

  await expect.element(page.getByText('Drop YAML file')).toBeVisible()

  // Drop an unaccepted file -> ignored.
  const dropZone = document.querySelector<HTMLElement>(
    '[data-slot="file-drop-zone"]',
  )!
  const badTransfer = new DataTransfer()
  badTransfer.items.add(
    new File(['hello'], 'notes.txt', { type: 'text/plain' }),
  )
  dropZone.dispatchEvent(
    new DragEvent('drop', { bubbles: true, dataTransfer: badTransfer }),
  )
  expect(onChange).not.toHaveBeenCalled()

  // Drop an accepted YAML file -> calls onFileRead and onChange.
  const goodTransfer = new DataTransfer()
  goodTransfer.items.add(
    new File(['mixed-port: 7890\n'], 'clash.yaml', { type: 'text/yaml' }),
  )
  dropZone.dispatchEvent(
    new DragEvent('drop', { bubbles: true, dataTransfer: goodTransfer }),
  )

  await expect.poll(() => onChange.mock.calls.length).toBe(1)
  expect(onChange).toHaveBeenCalledWith('clash.yaml')
  expect(onFileRead).toHaveBeenCalledWith('mixed-port: 7890\n')
  await expect.element(page.getByText('clash.yaml')).toBeVisible()
})
