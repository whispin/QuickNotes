// 语音自动追问 through the real shortcuts.ts and transcription.ts, one test per
// main-process scenario of its spec
const { test } = require('node:test')
const assert = require('node:assert/strict')
const setup = require('./screenshot-harness.cjs')

/** A solved question with the switch on and recognition running */
async function solved(t, settings = {}, sources) {
  const h = setup(t, { screenshotVoiceFollowUp: true, ...settings })
  await h.listen(sources)
  await h.press('takeScreenshot')
  await h.last().text('A1')
  await h.last().end()
  return h
}

const voiceRequests = (h) => h.requests.filter((request) => request.kind === 'voice')
const SHOT = 'user:这是屏幕截图[图]'
const ASKED = (heard) => `user:（对方口头追问，语音转录）\n${heard}`

/** Answer the request made last */
async function answer(h, text) {
  await h.last().text(text)
  await h.last().end()
}

test('with the switch off, speech only accumulates', async (t) => {
  const h = await solved(t, { screenshotVoiceFollowUp: false })
  await h.hear('能不能优化到线性？')
  assert.equal(h.requests.length, 1)
  assert.equal(h.api.hasScreenshotConversation(), true)
  await h.press('takeScreenshot')
  assert.match(h.last().messages[0], /能不能优化到线性？/)
})

test('a question about the answer is asked at once and lands below it', async (t) => {
  const h = await solved(t)
  await h.hear('能不能优化到线性？')
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.last().heard, '能不能优化到线性？')
  assert.equal(h.last().query, '能不能优化到线性？')
  await answer(h, '可以，用快速选择')
  assert.equal(h.pageText(), 'A1\n\n---\n\n可以，用快速选择')
  assert.deepEqual(h.sentOn('reasoning-round-start'), [['能不能优化到线性？']])
  assert.match(h.mobile().text, /> 能不能优化到线性？\n\n可以，用快速选择$/)
  assert.equal(h.mobile().status, 'done')
  // The sentence has left the transcript
  assert.equal(h.sentOn('transcription-cleared').length, 1)
})

test('a request that is no question counts too', async (t) => {
  const h = await solved(t)
  await h.hear('把它改成迭代的写法')
  assert.equal(voiceRequests(h).length, 1)
})

test('several rounds build on each other', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await answer(h, 'A2')
  await h.hear('改成这个写法看看')
  await answer(h, 'A3')
  await h.hear('它最坏情况呢？')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    ASKED('能做到线性吗？'),
    'assistant:A2',
    ASKED('改成这个写法看看'),
    'assistant:A3'
  ])
})

test('nothing is asked before there is an answer', async (t) => {
  const h = setup(t, { screenshotVoiceFollowUp: true })
  await h.listen()
  await h.hear('这道题你怎么做？')
  assert.equal(h.requests.length, 0)
  await h.press('takeScreenshot')
  assert.match(h.last().messages[0], /这道题你怎么做？/)
  await answer(h, 'A1')
  assert.equal(h.requests.length, 1)
})

test('a sentence arriving after the page was left asks nothing', async (t) => {
  const h = await solved(t)
  await h.leavePage()
  await h.hear('复杂度是多少？')
  assert.equal(voiceRequests(h).length, 0)
})

test('fillers ask nothing and go along with the next question', async (t) => {
  const h = await solved(t)
  await h.hear('好的')
  await h.hear('嗯')
  assert.equal(voiceRequests(h).length, 0)
  await h.hear('那空间复杂度呢？')
  assert.equal(h.last().heard, '好的嗯那空间复杂度呢？')
})

test('a reply that asks for none leaves no trace and the words go with the next', async (t) => {
  const h = await solved(t)
  const chunks = h.sentOn('solution-chunk').length
  await h.hear('我先看一下你的代码')
  await h.last().reason('对方只是在看')
  await h.last().text('（无需')
  await h.last().text('回应）')
  await h.last().end()
  assert.equal(h.sentOn('solution-chunk').length, chunks)
  assert.equal(h.sentOn('reasoning-chunk').length, 0)
  assert.equal(h.sentOn('reasoning-round-start').length, 0)
  assert.equal(h.sentOn('solution-duration').length, 1)
  assert.equal(h.sentOn('ai-loading-end').length, 2)
  assert.deepEqual([h.mobile().status, h.mobile().text], ['done', 'A1'])

  await h.hear('这里为什么用堆？')
  assert.equal(h.last().heard, '我先看一下你的代码这里为什么用堆？')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:A1'])
})

test('questions asked during an answer are sent together when it ends', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await h.last().text('可以')
  await h.hear('最坏情况呢？')
  await h.hear('空间复杂度呢？')
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.last().signal.aborted, false)
  await h.last().end()
  assert.equal(voiceRequests(h).length, 2)
  assert.equal(h.last().heard, '最坏情况呢？空间复杂度呢？')
})

test('stopping the answer on screen goes on to what waits', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await h.last().text('可以，先')
  await h.hear('最坏情况呢？')
  await h.press('stopSolutionStream')
  assert.equal(voiceRequests(h).length, 2)
  assert.deepEqual(h.last().messages.slice(-2), [ASKED('能做到线性吗？'), 'assistant:可以，先'])
})

test('after a failed request nothing is retried until the next question', async (t) => {
  const h = await solved(t)
  await h.ask('手动追问')
  await h.last().text('半句')
  await h.hear('最坏情况呢？')
  await h.last().fail('network down')
  assert.equal(voiceRequests(h).length, 0)
  await h.hear('空间复杂度呢？')
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.last().heard, '最坏情况呢？空间复杂度呢？')
})

test('a failed voice follow-up reports it, keeps the answer and the words', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await h.last().fail('network down')
  assert.equal(h.sentOn('solution-error').length, 1)
  assert.equal(h.pageText(), 'A1')
  assert.deepEqual([h.mobile().status, h.mobile().text], ['error', 'A1'])
  assert.equal(voiceRequests(h).length, 1)
  await h.hear('最坏情况呢？')
  assert.equal(h.last().heard, '能做到线性吗？最坏情况呢？')
})

test('a second sentence before anything shows is merged into one round', async (t) => {
  const h = await solved(t)
  await h.hear('这个复杂度是多少？')
  const first = h.last()
  await first.reason('想')
  await h.hear('最坏情况呢？')
  assert.equal(first.signal.aborted, true)
  assert.equal(h.last().heard, '这个复杂度是多少？最坏情况呢？')
  assert.equal(h.mobile().status, 'streaming')
  await answer(h, 'O(n log k)')
  assert.equal(h.sentOn('reasoning-round-start').length, 1)
  assert.equal(h.pageText(), 'A1\n\n---\n\nO(n log k)')
  assert.deepEqual(h.sentOn('ai-loading-end').length, 2)
})

test('stopping before anything shows restores the page and asks nothing again', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await h.press('stopSolutionStream')
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.pageText(), 'A1')
  assert.deepEqual([h.mobile().status, h.mobile().text], ['done', 'A1'])
})

test('a typed question goes first; the spoken one follows it', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  const spoken = h.last()
  await h.ask('手动追问')
  assert.equal(spoken.signal.aborted, true)
  assert.equal(voiceRequests(h).length, 1)
  await answer(h, 'A2')
  assert.equal(voiceRequests(h).length, 2)
  assert.equal(h.last().heard, '能做到线性吗？')
  assert.deepEqual(h.last().messages.slice(-2), ['user:手动追问', 'assistant:A2'])
})

test('an appended screenshot takes the words of a follow-up that showed nothing', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  await h.press('appendScreenshot')
  assert.equal(h.last().kind, 'general')
  assert.match(h.last().messages.at(-1), /能做到线性吗？/)
  await answer(h, 'A2')
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.last().messages.filter((line) => line.includes('能做到线性吗')).length, 1)
})

test('nothing is asked while a screenshot is being captured', async (t) => {
  const h = await solved(t)
  const release = h.holdCapture()
  await h.press('appendScreenshot')
  await h.hear('复杂度是多少？')
  assert.equal(voiceRequests(h).length, 0)
  await release()
  assert.equal(h.last().kind, 'general')
  assert.match(h.last().messages.at(-1), /复杂度是多少？/)
  await answer(h, 'A2')
  assert.equal(voiceRequests(h).length, 0)
})

test('a capture stopped by the user gives the waiting words their turn', async (t) => {
  const h = await solved(t)
  const release = h.holdCapture()
  await h.press('appendScreenshot')
  await h.hear('复杂度是多少？')
  await h.press('stopSolutionStream')
  await release()
  assert.equal(voiceRequests(h).length, 1)
})

test('a sentence sent half spoken is not asked again when it ends', async (t) => {
  const h = await solved(t)
  await h.hear('那最坏情况呢', { final: false })
  await h.press('appendScreenshot')
  await answer(h, 'A2')
  await h.hear('那最坏情况呢？')
  assert.equal(voiceRequests(h).length, 0)
})

test('clearing the transcript drops what waits and what has not shown', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  const held = h.last()
  await h.press('clearTranscription')
  assert.equal(held.signal.aborted, true)
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.pageText(), 'A1')

  await h.ask('手动追问')
  await h.last().text('A2')
  await h.hear('最坏情况呢？')
  await h.press('clearTranscription')
  await h.last().end()
  assert.equal(voiceRequests(h).length, 1)
  assert.equal(h.pageText(), 'A1\n\n---\n\nA2')
})

test('a 框选 screenshot waiting for its question holds follow-ups back', async (t) => {
  const h = await solved(t)
  h.setPicked({ image: 'snip', ask: true })
  await h.press('snipAppendScreenshot')
  await h.hear('复杂度是多少？')
  assert.equal(voiceRequests(h).length, 0)
  h.handlers.get('cancelSnipQuestion')()
  await h.tick()
  assert.equal(voiceRequests(h).length, 1)
})

test('the clipboard keeps the solution; copying by hand takes the follow-up', async (t) => {
  const h = await solved(t, { codeCopyToClipboard: true })
  assert.deepEqual(h.clipboardWrites, ['A1'])
  await h.hear('能做到线性吗？')
  await answer(h, '可以')
  assert.deepEqual(h.clipboardWrites, ['A1'])
  await h.press('copyAnswer')
  assert.equal(h.clipboardWrites.at(-1), '可以')
})

test('copying while a follow-up is held back still takes the answer on screen', async (t) => {
  const h = await solved(t)
  await h.ask('手动追问')
  await h.last().text('半截回答')
  await h.press('stopSolutionStream')
  await h.hear('能做到线性吗？')
  await h.press('copyAnswer')
  assert.equal(h.clipboardWrites.at(-1), '半截回答')
})

test('the phones’ quote is escaped and on one line', async (t) => {
  const h = await solved(t)
  await h.hear('用 *arr 和\n# 标题 呢？')
  await answer(h, 'A2')
  assert.ok(h.mobile().text.includes('> 用 \\*arr 和 \\# 标题 呢？\n\nA2'))
})

const BOTH = ['system', 'microphone']

test('the user’s own words go along, labelled, and only the question is quoted', async (t) => {
  const h = await solved(t, {}, BOTH)
  await h.hear('我先排序再取前 k 个', { source: 'microphone' })
  assert.equal(voiceRequests(h).length, 0)
  await h.hear('复杂度能再降吗？')
  assert.equal(h.last().heard, '我（实际回答）：我先排序再取前 k 个\n对方：复杂度能再降吗？')
  assert.equal(h.last().query, '复杂度能再降吗？')
  await answer(h, 'A2')
  assert.deepEqual(h.sentOn('reasoning-round-start'), [['复杂度能再降吗？']])
  assert.doesNotMatch(h.mobile().text, /我先排序/)
})

test('own speech does not withdraw a follow-up that has not shown', async (t) => {
  const h = await solved(t, {}, BOTH)
  await h.hear('复杂度能再降吗？')
  const held = h.last()
  await h.hear('我想一下这个问题', { source: 'microphone' })
  assert.equal(held.signal.aborted, false)
  await answer(h, 'A2')
  assert.equal(voiceRequests(h).length, 1)
})

test('a new question leaves own speech behind; an appended screenshot keeps it', async (t) => {
  const h = await solved(t, {}, BOTH)
  await h.hear('我会用最小堆', { source: 'microphone' })
  await h.press('appendScreenshot')
  assert.match(h.last().messages.at(-1), /我（实际回答）：我会用最小堆/)
  assert.equal(h.last().query, '')
  await answer(h, 'A2')

  await h.hear('我刚才说的是上一题', { source: 'microphone' })
  await h.hear('下一题看这个')
  await answer(h, '（无需回应）')
  await h.press('takeScreenshot')
  assert.equal(h.last().messages.length, 1)
  assert.match(h.last().messages[0], /下一题看这个/)
  assert.doesNotMatch(h.last().messages[0], /上一题|实际回答/)
  assert.equal(h.sentOn('transcription-cleared').length >= 2, true)
})

test('a 框选 screenshot taking the words of a held-back follow-up leaves nothing waiting', async (t) => {
  const h = await solved(t)
  await h.hear('能做到线性吗？')
  h.setPicked({ image: 'snip', ask: false })
  await h.press('snipAppendScreenshot')
  await h.hear('好的')
  await answer(h, 'A2')
  assert.equal(voiceRequests(h).length, 1)
})

test('typed follow-ups and appended screenshots start their rounds without a question', async (t) => {
  const h = await solved(t)
  await h.ask('手动追问')
  await answer(h, 'A2')
  await h.press('appendScreenshot')
  await answer(h, 'A3')
  assert.deepEqual(h.sentOn('reasoning-round-start'), [[], []])
  assert.doesNotMatch(h.mobile().text, />/)
})
