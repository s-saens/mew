export {
  createTmuxManager,
  isValidSessionName,
  TmuxError,
  type TmuxManager,
  type TmuxManagerOptions,
  type TmuxSession,
} from './tmux.ts'
export { attachTmuxWebSocket } from './tmuxWs.ts'
export { createTerminalManager, managedHerdrEnv } from './terminal-manager.ts'
export { createDirectTerminal, stopDirectTerminal, directTerminalNames, type DirectTerminalKind } from './direct-terminal.ts'
export {
  ensureHerdrTerminal,
  findHerdrCoreExecutable,
  herdrCoreInstallSpec,
  herdrCoreInstallSupported,
  herdrTerminalName,
  isHerdrTerminalLive,
  stopHerdrTerminal,
  type HerdrCoreInstallSpec,
} from './herdr-core.ts'
export { terminalBackend } from './backends/index.ts'
export { createTmuxRouter } from './router.ts'
export { AGENT_TERMINAL_SESSION_PREFIX, COMMAND_SESSION_PREFIX, isAgentTerminalSession, isCommandSession, isHiddenTmuxSession } from '../commandSession.ts'
