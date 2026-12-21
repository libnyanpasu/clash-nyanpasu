import { m } from '@/paraglide/messages'
import { byteUnitLabel } from '@/utils/information-unit'
import { useSetting } from '@nyanpasu/query'
import { LogLimitRow } from './log-limit-row'

const DEFAULT_LOG_FILES = 7
const DEFAULT_LOG_FILE_SIZE = 10

export default function LogFileConfig() {
  const files = useSetting('max_log_files')
  const size = useSetting('max_log_file_size')

  return (
    <>
      <LogLimitRow
        label={m.settings_nyanpasu_max_log_files_label()}
        value={files.value ?? DEFAULT_LOG_FILES}
        defaultValue={DEFAULT_LOG_FILES}
        min={1}
        max={365}
        presets={[3, DEFAULT_LOG_FILES, 14, 30]}
        disabled={files.value == null || files.isPending}
        onCommit={(value) => files.upsert(value)}
      />

      <LogLimitRow
        label={m.settings_nyanpasu_max_log_file_size_label()}
        value={size.value ?? DEFAULT_LOG_FILE_SIZE}
        defaultValue={DEFAULT_LOG_FILE_SIZE}
        min={1}
        max={1024}
        presets={[5, DEFAULT_LOG_FILE_SIZE, 20, 50, 100]}
        unit={byteUnitLabel('MiB')}
        disabled={size.value == null || size.isPending}
        onCommit={(value) => size.upsert(value)}
      />
    </>
  )
}
