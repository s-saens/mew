import { deferredComponent } from './deferred-component'

type MemoModule = { default: typeof import('./shared-memo')['SharedMemo'] }
let pending: Promise<MemoModule> | undefined
let prepared: MemoModule | undefined

function loadSharedMemo(): Promise<MemoModule> {
  return pending ??= import('./shared-memo').then(module => prepared = { default: module.SharedMemo }, error => { pending = undefined; throw error })
}

/** Download the memo code before the first open so the panel renders without a loading frame. */
export function prepareSharedMemo(): void {
  void loadSharedMemo().catch(() => {})
}

export const DeferredSharedMemo = deferredComponent(loadSharedMemo, undefined, { suspend: false, prepared: () => prepared?.default })
