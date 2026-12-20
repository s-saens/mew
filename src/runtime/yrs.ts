export type Yrs = typeof import('ywasm')

let loader: (() => Promise<Yrs>) | undefined
let pending: Promise<Yrs> | undefined

export function registerYrs(load: () => Promise<Yrs>) {
  loader = load
  pending = undefined
}

export function hasYrs() { return !!loader }

export function loadYrs() {
  if (!loader) return undefined
  return pending ??= loader().catch(error => {
    pending = undefined
    throw error
  })
}
