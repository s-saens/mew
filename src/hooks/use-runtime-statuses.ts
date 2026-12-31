import { useCallback, useSyncExternalStore } from 'react'
import { quotaOptedIn, runtimeStatus, runtimeStatusSnapshot, watchRuntimeStatuses } from '../utils/agent-usage'

/** Subscribes a view to the shared runtime status model. While mounted and enabled, the model keeps these runtimes fresh. */
export function useRuntimeStatuses(account: string, runtimes: string[], enabled = true) {
  const ids = enabled ? runtimes.join(',') : ''
  const subscribe = useCallback((notify: () => void) => ids ? watchRuntimeStatuses(account, ids.split(','), notify) : () => {}, [account, ids])
  const state = useSyncExternalStore(subscribe, runtimeStatusSnapshot)
  return {
    now: state.now,
    statusOf: (runtime: string) => runtimeStatus(state, account, runtime),
    optedIn: (runtime: string) => quotaOptedIn(state, account, runtime),
  }
}
