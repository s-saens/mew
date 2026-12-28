import { createContext } from 'react'

/** Groups the edits of one drag into a single undo step. Each update replaces the previous one; null ends the drag. */
export const LiveEditContext = createContext<(update: (() => void) | null) => void>(update => update?.())
