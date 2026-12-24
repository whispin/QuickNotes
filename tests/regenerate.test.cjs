// 重新生成: the latest answer made again, through the real shortcuts.ts, and the
// page's side of it
const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')
const setup = require('./screenshot-harness.cjs')

const SHOT = 'user:这是屏幕截图[图]'

/** Answer the request made last */
async function answer(h, text) {
  await h.last().text(text)
  await h.last().end()
}

async function solved(t, settings) {
  const h = setup(t, settings)
  await h.press('takeScreenshot')
  await answer(h, 'A1')
  return h
}

test('the first answer is asked again and takes the old one’s place', async (t) => {
  const h = await solved(t, { codeCopyToClipboard: true })
  await h.press('regenerate')
  assert.equal(h.requests.length, 2)
  assert.equal(h.last().kind, 'solution')
  assert.deepEqual(h.last().messages, [SHOT])
  assert.equal(h.sentOn('solution-restart').length, 1)
  assert.equal(h.mobile().text, '')
  await answer(h, 'B1')
  assert.equal(h.mobile().text, 'B1')
  assert.equal(h.mobile().status, 'done')
  assert.deepEqual(h.clipboardWrites, ['A1', 'B1'])
  await h.ask('然后呢')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:B1', 'user:然后呢'])
})

test('a follow-up is asked again with its question, without its old answer', async (t) => {
  const h = await solved(t)
  await h.ask('能更快吗')
  await answer(h, 'A2')
  await h.press('regenerate')
  assert.equal(h.last().kind, 'follow-up')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:A1', 'user:能更快吗'])
  await answer(h, 'B2')
  assert.equal(h.mobile().text, 'A1\n\n---\n\nB2')
  await h.ask('还有吗')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    'user:能更快吗',
    'assistant:B2',
    'user:还有吗'
  ])
})

test('an appended screenshot is asked again with both screenshots', async (t) => {
  const h = await solved(t)
  await h.press('appendScreenshot')
  const asked = h.last().messages
  await answer(h, 'A2')
  await h.press('regenerate')
  assert.equal(h.last().kind, 'general')
  assert.deepEqual(h.last().messages, asked)
  await answer(h, 'B2')
  assert.equal(h.mobile().text, 'A1\n\n---\n\nB2')
})

test('an answer still streaming is replaced, not kept', async (t) => {
  const h = setup(t)
  await h.press('takeScreenshot')
  const first = h.last()
  await first.text('半截')
  await h.press('regenerate')
  assert.equal(first.signal.aborted, true)
  assert.deepEqual(h.last().messages, [SHOT])
  assert.equal(h.mobile().text, '')
  await answer(h, 'B1')
  await h.ask('然后呢')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:B1', 'user:然后呢'])
})

test('a failed request is made again', async (t) => {
  t.mock.method(console, 'error', () => {})
  const h = await solved(t)
  await h.ask('能更快吗')
  await h.last().fail('网络错误')
  await h.press('regenerate')
  assert.equal(h.last().kind, 'follow-up')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:A1', 'user:能更快吗'])
  await answer(h, 'A2')
  assert.equal(h.mobile().text, 'A1\n\n---\n\nA2')
  assert.equal(h.mobile().status, 'done')
})

test('a voice follow-up is asked again with the same words, its quote kept', async (t) => {
  const h = setup(t, { screenshotVoiceFollowUp: true })
  await h.listen()
  await h.press('takeScreenshot')
  await answer(h, 'A1')
  await h.hear('能不能优化到线性？')
  await answer(h, '第一版回答')
  await h.press('regenerate')
  assert.equal(h.last().kind, 'voice')
  assert.equal(h.last().heard, '能不能优化到线性？')
  await answer(h, '第二版回答')
  assert.equal(h.mobile().text, 'A1\n\n---\n\n> 能不能优化到线性？\n\n第二版回答')
})

test('a held-back follow-up gives way, and goes after the regenerated answer', async (t) => {
  const h = setup(t, { screenshotVoiceFollowUp: true })
  await h.listen()
  await h.press('takeScreenshot')
  await answer(h, 'A1')
  await h.hear('能不能优化到线性？')
  const held = h.last()
  await h.press('regenerate')
  assert.equal(held.signal.aborted, true)
  assert.equal(h.last().kind, 'solution')
  await answer(h, 'B1')
  assert.equal(h.last().kind, 'voice')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:B1'])
  assert.equal(h.last().heard, '能不能优化到线性？')
})

test('nothing is asked with no answer to make again, or during a capture', async (t) => {
  const h = setup(t)
  await h.press('regenerate')
  assert.equal(h.requests.length, 0)
  await h.press('takeScreenshot')
  await answer(h, 'A1')
  const release = h.holdCapture()
  await h.press('takeScreenshot')
  await h.press('regenerate')
  assert.equal(h.requests.length, 1)
  await release()
  assert.equal(h.requests.length, 2)
})

test('the status bar button runs it, and in 对话模式 it goes to the hints', async (t) => {
  const h = await solved(t)
  assert.equal(h.handlers.get('triggerAction')({ sender: {} }, 'regenerate'), true)
  await h.tick()
  assert.equal(h.requests.length, 2)
  h.state.inCoderPage = false
  h.state.inConversationPage = true
  assert.equal(h.handlers.get('triggerAction')({ sender: {} }, 'regenerate'), true)
  assert.equal(h.hintRegenerations.length, 1)
  assert.equal(h.requests.length, 2)
})

test('the page empties the latest round only, keeping its question', () => {
  const { useSolutionStore } = load('src/renderer/src/lib/store/solution.ts')
  const store = useSolutionStore.getState()
  store.clearSolution()
  store.addSolutionChunk('A1\n\n---\n\n')
  store.startReasoningRound(useSolutionStore.getState().solutionChunks.join('').length, '原话')
  store.addReasoningChunk('想一想')
  store.addSolutionChunk('A2')
  store.setRoundOpen(1, true)
  store.setErrorMessage('失败了')
  store.restartLastRound()
  const after = useSolutionStore.getState()
  assert.equal(after.solutionChunks.join(''), 'A1\n\n---\n\n')
  assert.deepEqual(after.reasoningRounds[1], { chunks: [], textStart: 9, question: '原话' })
  assert.deepEqual(after.roundUi, {})
  assert.equal(after.liveRound, null)
  assert.equal(after.errorMessage, null)
})
