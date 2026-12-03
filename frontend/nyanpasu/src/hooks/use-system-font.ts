import { SYSTEM_FONT_KV_KEY } from '@/utils/system-font'
import { useKvStorage } from '@nyanpasu/query'

/** Whether the UI uses the platform font instead of the bundled stack. */
export default function useSystemFont() {
  return useKvStorage<boolean>(SYSTEM_FONT_KV_KEY, false)
}
