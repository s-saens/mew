/** The part of Mew a host process belongs to. Processes with the same id form one group. */
export interface MewProcess {
  id: string
  kind: 'server' | 'agent' | 'terminal'
  /** Agent groups only: runtime id and the folder the conversation runs in. */
  runtime?: string
  workspace?: string
}
