// Mew가 예전에 만든 Claude 세션을 `claude --resume` 목록에 보이게 한다(ADR 0241).
// 사용: node server/claude-session-visibility.ts [--apply]   (기본은 대상만 출력)
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { DATA_DIR } from './dataDir.ts'
import { sessionDirPath } from './agentUsage.ts'

const HIDDEN = Buffer.from('"entrypoint":"sdk-ts"')
// 길이를 맞춘다(값 뒤 공백은 JSON에서 허용된다). 파일을 다시 쓰지 않으니 이어 쓰는 중이어도 안전하다.
const VISIBLE = Buffer.from('"entrypoint":"mew"'.padEnd(HIDDEN.length))

/** 바꿨거나(apply) 바꿔야 할 줄 수. 원본은 backupDir에 먼저 복사한다. */
export function revealClaudeSession(file: string, backupDir: string, apply: boolean): number {
  const data = fs.readFileSync(file)
  const offsets: number[] = []
  for (let at = data.indexOf(HIDDEN); at !== -1; at = data.indexOf(HIDDEN, at + HIDDEN.length)) offsets.push(at)
  if (!apply || !offsets.length) return offsets.length
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })
  const backup = path.join(backupDir, path.basename(file))
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, data, { mode: 0o600 })
  const { atime, mtime } = fs.statSync(file)
  const handle = fs.openSync(file, 'r+')
  try {
    for (const at of offsets) fs.writeSync(handle, VISIBLE, 0, VISIBLE.length, at)
  } finally { fs.closeSync(handle) }
  fs.utimesSync(file, atime, mtime) // 목록의 시간 순서를 지킨다
  return offsets.length
}

function main(apply: boolean) {
  const store = new DatabaseSync(path.join(DATA_DIR, 'agent-transcripts/transcripts.sqlite'), { readOnly: true })
  const sessions = store.prepare("SELECT DISTINCT cwd, session_id AS id FROM sessions WHERE runtime = 'claude'").all() as { cwd: string; id: string }[]
  store.close()
  const backupDir = path.join(DATA_DIR, 'claude-session-backup')
  let changed = 0
  for (const { cwd, id } of sessions) {
    const file = path.join(sessionDirPath(cwd), `${path.basename(id)}.jsonl`)
    if (fs.existsSync(file) && revealClaudeSession(file, backupDir, apply)) changed++
  }
  console.log(apply
    ? `${changed}개 대화를 바꿨습니다. 원본: ${backupDir}`
    : `${sessions.length}개 중 ${changed}개 대화가 숨겨져 있습니다. 바꾸려면 --apply`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.includes('--apply'))
