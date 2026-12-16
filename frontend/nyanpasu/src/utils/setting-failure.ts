import { m } from '@/paraglide/messages'
import { message } from './notification'

export const reportSettingFailure = (error: unknown) =>
  message(m.activity_save_failed(), { kind: 'error', error })
