const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-source.cjs')

const { createVoiceFollowUp } = load('src/main/voice-follow-up.ts')

function harness({ free = true } = {}) {
  const state = { free, sends: 0 }
  const voice = createVoiceFollowUp({
    worthAnswering: (text) => text !== '嗯',
    canSend: () => state.free,
    send: () => state.sends++
  })
  return { voice, state }
}

test('a sentence worth answering is sent at once', () => {
  const { voice, state } = harness()
  voice.heard('能不能优化', 'system')
  assert.equal(state.sends, 1)
  // Covered by that send: the end of its answer sends nothing more
  voice.resume()
  assert.equal(state.sends, 1)
})

test('other sentences of the other side and the user’s own speech ask for nothing', () => {
  const { voice, state } = harness()
  voice.heard('嗯', 'system')
  voice.heard('我先排序再取前 k 个', 'microphone')
  voice.resume()
  assert.equal(state.sends, 0)
})

test('what arrives while busy is sent once when free, however many sentences', () => {
  const { voice, state } = harness({ free: false })
  voice.heard('复杂度呢', 'system')
  voice.heard('最坏情况呢', 'system')
  assert.equal(state.sends, 0)
  state.free = true
  voice.resume()
  voice.resume()
  assert.equal(state.sends, 1)
})

test('a filler or own speech does not disturb what waits', () => {
  const { voice, state } = harness({ free: false })
  voice.heard('复杂度呢', 'system')
  voice.heard('嗯', 'system')
  voice.heard('我想一下', 'microphone')
  state.free = true
  voice.resume()
  assert.equal(state.sends, 1)
})

test('dropped words are not sent', () => {
  const { voice, state } = harness({ free: false })
  voice.heard('复杂度呢', 'system')
  voice.drop()
  state.free = true
  voice.resume()
  assert.equal(state.sends, 0)
})

test('words kept after losing to a typed question are sent when it is done', () => {
  const { voice, state } = harness()
  voice.heard('复杂度呢', 'system')
  state.free = false
  voice.keep()
  state.free = true
  voice.resume()
  assert.equal(state.sends, 2)
})

/** ai.ts with the SDK faked: what one request would send */
async function sentRequest(heard, query) {
  const calls = {}
  const ai = load('src/main/ai.ts', {
    ai: {
      streamText: (options) => {
        calls.request = options
        return {
          fullStream: (async function* () {
            /* no chunks */
          })()
        }
      }
    },
    '@ai-sdk/openai-compatible': {
      createOpenAICompatible: () => ({ chatModel: (model) => model })
    },
    './settings': {
      settings: { customPrompt: '解题场景提示词' },
      getModeProfile: () => ({ apiKey: 'k', apiBaseURL: '', apiHeaders: '', model: 'm' })
    },
    './thinking': {
      createReasoningEffortFetch: () => null,
      createThinkingOffFetch: () => null
    },
    './api-fetch': { apiFetch: null },
    './knowledge': { getKnowledgePrompt: async () => '' },
    './external-knowledge': {
      getExternalReference: async (_mode, asked) => {
        calls.query = asked
        return ''
      },
      withReference: (messages) => messages
    }
  })
  const history = [{ role: 'assistant', content: 'A1' }]
  for await (const chunk of ai.getVoiceFollowUpStream(history, heard, undefined, query)) {
    assert.fail(`unexpected chunk ${chunk}`)
  }
  assert.equal(history.length, 1, 'the conversation itself is left alone')
  return calls
}

test('a voice follow-up asks for a short spoken answer, after the history', async () => {
  const { request, query } = await sentRequest('能不能降到线性？', '能不能降到线性？')
  assert.equal(request.system, '解题场景提示词')
  assert.equal(request.messages.length, 2)
  const [{ text }] = request.messages[1].content
  assert.match(text, /语音转录/)
  assert.match(text, /能不能降到线性？/)
  assert.match(text, /一句可以直接说出口的回答/)
  assert.match(text, /只有对方要求写代码或改代码时才给代码/)
  assert.match(text, /（无需回应）/)
  assert.doesNotMatch(text, /我（实际回答）/)
  assert.equal(query, '能不能降到线性？')
})

test('a voice follow-up with the user’s own words says they are not the question', async () => {
  const heard = '我（实际回答）：我先排序\n对方：能再快吗？'
  const { request, query } = await sentRequest(heard, '能再快吗？')
  const [{ text }] = request.messages[1].content
  assert.match(text, /不是对方的问题/)
  assert.ok(text.includes(heard))
  assert.equal(query, '能再快吗？')
})
