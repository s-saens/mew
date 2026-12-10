import './config.ts'
import { createTerminalManager } from '@mew/tmux-term/server'

const [dataDirectory, namespace, session, cwd, command] = process.argv.slice(2)
if (!dataDirectory || !namespace || !session || !cwd || !command) throw new Error('Missing scheduled terminal arguments')
process.env.MEW_DATA_DIR = dataDirectory
process.env.MEW_HC_SESSION = namespace
const manager = createTerminalManager({ cwd })
if (!(await manager.list()).some(row => row.name === session)) await manager.startCommand(session, command, cwd)
