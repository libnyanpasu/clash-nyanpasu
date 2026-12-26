import type { m } from '@/paraglide/messages'
import type {
  ActionRequest_Deserialize,
  HistoryVersion,
  NoticeVersion,
} from '@nyanpasu/rpc/types'

export type MessageRef =
  | { key: keyof typeof m; params?: Record<string, string | number> }
  | { text: string }
export type Source =
  | 'core'
  | 'service'
  | 'profile'
  | 'provider'
  | 'update'
  | 'sync'
  | 'import'
  | 'effect'
  | 'config'
export type Action =
  | { kind: 'cancel' | 'retry'; request: ActionRequest_Deserialize }
  | {
      kind:
        | 'logs'
        | 'restart'
        | 'service'
        | 'channel'
        | 'update'
        | 'repair_core'
        | 'sync'
        | 'profiles'
        | 'settings'
        | 'details'
        | 'tasks'
    }
  | {
      kind: 'activate' | 'candidate' | 'retryProvider' | 'retryRule' | 'profile'
      id: string
    }
export type Severity = 'info' | 'success' | 'warning' | 'error'
export interface EventData {
  key: string
  source: Source
  title: MessageRef
  body?: MessageRef
  detail?: string
  candidate?: string
  actions?: Action[]
  severity: Severity
  groupKey?: string
  subscription?: { uid: string; name: string }
  count?: number
  persistent?: boolean
  busy?: boolean
  silent?: boolean
}
export interface Notice extends EventData {
  linkedTask?: string
  version?: NoticeVersion
  history?: HistoryVersion
  count: number
  state: 'active' | 'resolved' | 'history'
  revision: number
  updatedAt: number
  firstAt: number
  seenRevision: number
  dismissedRevision?: number
}
export type Status = 'queued' | 'running' | 'failed' | 'succeeded' | 'cancelled'
export interface TaskData {
  id: string
  source: Source
  title: MessageRef
  status: Status
  parentId?: string
  progress?: {
    done: number
    total: number
    bytes?: boolean
    rate?: number
    failed?: number
  }
  action?: Action
  detail?: string
}
export interface Task extends TaskData {
  history?: HistoryVersion
  persistent?: boolean
  startedAt: number
  updatedAt: number
  seen?: boolean
}
export interface ActivityState {
  notices: Notice[]
  tasks: Task[]
  open: boolean
  target?: string
}
export type Change =
  | { type: 'upsert'; notice: EventData; increment?: boolean }
  | { type: 'resolve'; key: string; title: MessageRef; body?: MessageRef }
  | { type: 'remove'; key: string }
  | { type: 'dismiss'; key: string }
  | { type: 'task'; task: TaskData }
  | { type: 'finish'; id: string; status: Status }
  | { type: 'panel'; open: boolean; target?: string }
  | { type: 'read' }
  | { type: 'clear'; selection?: ActivityState }
  | { type: 'resetSimulation' }
  | { type: 'restore'; snapshot: ActivityState }
