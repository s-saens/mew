// 예약 작업 검증과 crontab 생성 — 실제 crontab은 건드리지 않고 순수 함수만 확인한다.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ScheduleError, buildCommand, jobSessionName, mergeCrontab, normalizeJobs, otherLines } from './schedules.ts'
import { runScheduledPrompt } from './runAgentJob.ts'

const base = { id: '11111111-2222-4333-8444-555555555555', name: '야간 정리', cron: '0 2 * * *', project: '', agent: 'claude', prompt: '문서 정리해줘', enabled: true }
const preset = { runtime: 'codex', modelId: 'chosen-model' }

test('조합·프롬프트 파일을 동기화하고 삭제 시 함께 정리한다', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-schedule-files-'))
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { writeJobs, readJobs, choiceFile, promptFile, logFile, readScheduleOutput } from ${JSON.stringify(new URL('./schedules.ts', import.meta.url).href)};
      const job = ${JSON.stringify({ ...base, agent: preset.runtime, modelId: preset.modelId })};
      writeJobs([job]);
      assert.deepEqual(readJobs(), [job]);
      assert.deepEqual(JSON.parse(fs.readFileSync(choiceFile(job.id), 'utf8')), { runtime: job.agent, modelId: job.modelId });
      assert.equal(fs.readFileSync(promptFile(job.id), 'utf8'), job.prompt + '\\n');
      assert.equal(readScheduleOutput(job.id), '');
      fs.writeFileSync(logFile(job.id), '\\x1b[31msaved output\\x1b[0m');
      assert.equal(readScheduleOutput(job.id), 'saved output');
      assert.throws(() => readScheduleOutput('../escape'));
      writeJobs([]);
      assert.equal(fs.existsSync(choiceFile(job.id)), false);
      assert.equal(fs.existsSync(promptFile(job.id)), false);
      assert.deepEqual(readJobs(), []);
    `], { env: { ...process.env, MEW_DATA_DIR: directory }, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})

test('예약 저장은 런타임·모델·노력도를 고정하고 예전 에이전트셋 사본은 조합만 옮긴다', () => {
  const [job] = normalizeJobs([{ ...base, ...preset, agent: 'codex' }], [])
  assert.equal(job.agent, 'codex')
  assert.equal(job.modelId, preset.modelId)
  assert.deepEqual(normalizeJobs([job])[0], job, '저장한 조합을 다시 읽는다')
  assert.ok(buildCommand(job).includes(`${job.id}.choice.json`))
  const [migrated] = normalizeJobs([{ ...base, agent: 'codex', agentSet: { id: 'old', name: '문서 검토', role: '검토 역할', ...preset } }])
  assert.deepEqual(migrated, { ...base, agent: 'codex', modelId: preset.modelId })
  assert.deepEqual(normalizeJobs([base], []), [base], '모델이 없으면 런타임 기본값')
  assert.throws(() => normalizeJobs([{ ...base, agent: 'tmux' }], []), ScheduleError)
  assert.throws(() => normalizeJobs([{ ...base, thinkingId: 'high' }], []), ScheduleError)
})

test('예약 실행은 전체 허용과 모델 적용 뒤 프롬프트만 전달하고 모델 실패 시 실행하지 않는다', async () => {
  const calls: string[] = []
  const session = {
    useFullAccess: async () => { calls.push('full-access') },
    setModel: async (model: string) => { calls.push(`model:${model}`) },
    runOnce: async (prompt: string) => { calls.push(prompt); return 'end_turn' },
  }
  await runScheduledPrompt(session, base.prompt, preset)
  assert.deepEqual(calls, ['full-access', `model:${preset.modelId}`, base.prompt])
  calls.length = 0
  await runScheduledPrompt(session, base.prompt)
  assert.deepEqual(calls, ['full-access', base.prompt])
  calls.length = 0
  await assert.rejects(runScheduledPrompt({ ...session, setModel: async () => { throw new Error('model unavailable') } }, base.prompt, preset), /model unavailable/)
  assert.deepEqual(calls, ['full-access'])
})

test('정상 입력은 그대로 통과한다', () => {
  const [job] = normalizeJobs([base])
  assert.equal(job.id, base.id)
  assert.equal(job.agent, 'claude')
  assert.equal(job.enabled, true)

  const [codex] = normalizeJobs([{ ...base, agent: 'codex' }])
  assert.equal(codex.agent, 'codex')
})

test('크론 필드에 셸 메타문자가 들어오면 거부한다', () => {
  for (const cron of ['0 2 * * * ; rm -rf /', '0 2 * *', '0 2 * * $(whoami)', '']) {
    assert.throws(() => normalizeJobs([{ ...base, cron }]), ScheduleError)
  }
})

test('알 수 없는 에이전트·빈 프롬프트는 거부한다', () => {
  assert.throws(() => normalizeJobs([{ ...base, agent: 'bash' }]), ScheduleError)
  assert.throws(() => normalizeJobs([{ ...base, prompt: '   ' }]), ScheduleError)
})

test('명령에는 프롬프트 본문이 아니라 프롬프트 파일 경로가 들어간다', () => {
  const [job] = normalizeJobs([{ ...base, prompt: "따옴표'와 % 기호" }])
  const cmd = buildCommand(job)
  assert.ok(cmd.includes(`${job.id}.prompt`))
  assert.ok(cmd.includes('runAgentJob.ts'))
  assert.ok(cmd.includes("--runtime '\\''claude'\\''") || cmd.includes("--runtime 'claude'"))
  assert.ok(!cmd.includes('따옴표'))
  assert.ok(!/(^|[^\\])%/.test(cmd), `크론 %가 escape되지 않음: ${cmd}`)
})

test('the cron entry starts the scoped terminal runner with the job name and cwd', () => {
  const [job] = normalizeJobs([base])
  const session = jobSessionName(job.id)
  const cmd = buildCommand(job)

  assert.ok(session.startsWith('mewcmd-'), `터미널 탭에서 숨겨지는 이름이 아님: ${session}`)
  assert.ok(/^[a-zA-Z0-9_-]{1,50}$/.test(session), `tmux 세션 이름 규칙 위반: ${session}`)
  assert.ok(cmd.includes('runScheduledTerminal.ts'), cmd)
  assert.ok(cmd.includes(`'${session}'`), cmd)
  assert.ok(!cmd.includes('send-keys'), cmd)
})

test('손으로 쓴 크론 줄은 보존하고 mew 줄만 교체한다', () => {
  const existing = '# 손으로 쓴 것\n0 5 * * * /usr/bin/backup.sh\n0 9 * * * old >> x 2>&1 # mew-job:11111111-2222-4333-8444-555555555555 옛 이름\n'
  const jobs = normalizeJobs([{ ...base, cron: '30 3 * * 1' }])
  const merged = mergeCrontab(existing, jobs)

  assert.ok(merged.includes('/usr/bin/backup.sh'))
  assert.ok(merged.includes('# 손으로 쓴 것'))
  assert.equal(merged.split('\n').filter((l) => l.includes('# mew-job:')).length, 1)
  assert.ok(merged.startsWith('# 손으로 쓴 것\n0 5 * * * /usr/bin/backup.sh\n30 3 * * 1 '))
  assert.equal(otherLines(merged).filter((l) => l.trim()).length, 2)
})

test('꺼진 작업은 crontab에 나가지 않는다', () => {
  const jobs = normalizeJobs([{ ...base, enabled: false }])
  assert.equal(mergeCrontab('', jobs), '')
})


test('예약 프롬프트 전에 모델과 노력도를 순서대로 적용한다', async () => {
  const calls: string[] = []
  await runScheduledPrompt({
    setModel: async id => { calls.push(id) },
    setThinking: async (configId, id) => { calls.push(`${configId}:${id}`) },
    runOnce: async () => { calls.push('prompt'); return 'end_turn' },
  }, 'review', { ...preset, runtime: 'claude', thinkingConfigId: 'effort', thinkingId: 'high' })
  assert.deepEqual(calls, ['chosen-model', 'effort:high', 'prompt'])
})
