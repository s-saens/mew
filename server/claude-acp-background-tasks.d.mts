export const BACKGROUND_TASKS_METHOD: '_mew/background_tasks'
export const SESSION_STATE_METHOD: '_mew/session_state'
export type ReportedBackgroundTask = { id: string; kind: string; description: string }
export type TapNotification = { method: string; params: Record<string, unknown> }
export function backgroundTasksFromMessage(message: unknown): ReportedBackgroundTask[] | null
export function notificationFromMessage(message: unknown): TapNotification | null
export function tapQuery(query: { next: (...args: unknown[]) => Promise<IteratorResult<unknown>> }, report: (notification: TapNotification) => void): void
export function installBackgroundTaskTap(Agent: unknown): boolean
export function withoutPreload(nodeOptions: string | undefined, url: string): string
