// What a 截图模式 conversation remembers from one round to the next
const { test } = require('node:test')
const assert = require('node:assert/strict')
const setup = require('./screenshot-harness.cjs')

/** A screenshot answered in full with `answer` */
async function solve(h, answer = 'A1') {
  await h.press('takeScreenshot')
  await h.last().text(answer)
  await h.last().end()
}

const SHOT = 'user:这是屏幕截图[图]'
const APPENDED =
  'user:这是下一部分截图，请结合之前所有截图和分析，继续分析解答，不要遗漏任何信息。[图]'

test('a follow-up stopped mid-answer stays in the conversation', async (t) => {
  const h = setup(t)
  await solve(h)
  await h.ask('Q2')
  await h.last().reason('想一下')
  await h.last().text('A2 部分')
  await h.press('stopSolutionStream')
  await h.ask('Q3')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    'user:Q2',
    'assistant:A2 部分',
    'user:Q3'
  ])
})

test('a follow-up that fails mid-answer stays in the conversation', async (t) => {
  const h = setup(t)
  await solve(h)
  await h.ask('Q2')
  await h.last().text('A2 部分')
  await h.last().fail('network down')
  await h.ask('Q3')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    'user:Q2',
    'assistant:A2 部分',
    'user:Q3'
  ])
})

test('a stopped first solution stays in the conversation', async (t) => {
  const h = setup(t)
  await h.press('takeScreenshot')
  await h.last().text('A1 部分')
  await h.press('stopSolutionStream')
  await h.ask('Q2')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:A1 部分', 'user:Q2'])
})

test('an answer replaced by an appended screenshot comes before that screenshot', async (t) => {
  const h = setup(t)
  await solve(h)
  await h.ask('Q2')
  await h.last().text('A2 部分')
  await h.press('appendScreenshot')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    'user:Q2',
    'assistant:A2 部分',
    APPENDED
  ])
})

test('an answer replaced by a new follow-up stays, in order', async (t) => {
  const h = setup(t)
  await solve(h)
  await h.ask('Q2')
  await h.last().text('A2 部分')
  await h.ask('Q3')
  assert.deepEqual(h.last().messages, [
    SHOT,
    'assistant:A1',
    'user:Q2',
    'assistant:A2 部分',
    'user:Q3'
  ])
})

test('a follow-up that showed nothing is not recorded', async (t) => {
  const h = setup(t)
  await solve(h)
  await h.ask('Q2')
  await h.last().reason('只有思考')
  await h.press('stopSolutionStream')
  await h.ask('Q3')
  await h.last().fail('network down')
  await h.ask('Q4')
  assert.deepEqual(h.last().messages, [SHOT, 'assistant:A1', 'user:Q4'])
})

for (const way of ['takeScreenshot', 'snipScreenshot']) {
  test(`${way} while the last answer streams starts a clean conversation`, async (t) => {
    const h = setup(t)
    await solve(h)
    await h.ask('旧题追问')
    await h.last().text('旧题回答')
    h.setPicked({ image: 'snip', ask: false })
    await h.press(way)
    await h.last().text('新题解答')
    await h.last().end()
    await h.ask('Q2')
    assert.deepEqual(h.last().messages, [SHOT, 'assistant:新题解答', 'user:Q2'])
  })
}
