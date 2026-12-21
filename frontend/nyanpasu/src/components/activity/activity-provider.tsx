import {
  createContext,
  useCallback,
  useContext,
  useState,
  type PropsWithChildren,
} from 'react'
import { activityReducer, initialActivity } from './activity-reducer'
import type { ActivityState, Change } from './types'

export const State = createContext(initialActivity)
export const Dispatch = createContext<((change: Change) => void) | null>(null)
export const useActivity = () => useContext(State)
export function usePublish() {
  const dispatch = useContext(Dispatch)
  if (!dispatch) throw new Error('ActivityProvider missing')
  return dispatch
}
export function ActivityProvider({
  children,
  initial = initialActivity,
}: PropsWithChildren<{ initial?: ActivityState }>) {
  const [state, setState] = useState(initial)
  const dispatch = useCallback((change: Change) => {
    const now = Date.now()
    const hidden = document.hidden
    setState((previous) => activityReducer(previous, change, now, hidden))
  }, [])
  return (
    <Dispatch value={dispatch}>
      <State value={state}>{children}</State>
    </Dispatch>
  )
}
