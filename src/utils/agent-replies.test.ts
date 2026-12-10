import assert from 'node:assert/strict'
import test from 'node:test'
import { agentReplyTagText } from './agent-replies.ts'

test('reply tag shows only the first five words', () => {
  assert.equal(agentReplyTagText('Agent answer'), 'Agent answer')
  assert.equal(agentReplyTagText('에이전트 패널에서 /docs를 입력하면 이름에 docs가 포함된'), '에이전트 패널에서 /docs를 입력하면 이름에…')
})
