const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const load = require('./load-source.cjs')

function createTempUserData(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiping-kb-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function createFakeSafeStorage({ available = true, asyncApi = true } = {}) {
  const prefix = Buffer.from('ENC:')
  const wrap = (plain) => Buffer.concat([prefix, Buffer.from(plain, 'utf-8')])
  const unwrap = (buf) => {
    if (!buf.subarray(0, prefix.length).equals(prefix)) throw new Error('bad wrapped key')
    return buf.subarray(prefix.length).toString('utf-8')
  }
  if (asyncApi) {
    return {
      isAsyncEncryptionAvailable: async () => available,
      encryptStringAsync: async (s) => wrap(s),
      decryptStringAsync: async (b) => ({ result: unwrap(b), shouldReEncrypt: false })
    }
  }
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => wrap(s),
    decryptString: (b) => unwrap(b)
  }
}

function loadKnowledge(userData, safeStorage, fsOverrides) {
  const handlers = new Map()
  const mocks = {
    electron: {
      app: { getPath: () => userData },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      safeStorage
    },
    './knowledge-parse': {
      extractFileText: async () => '',
      normalizeText: (s) => s.trim()
    },
    './settings': { dialogStartDir: () => undefined }
  }
  if (fsOverrides) mocks['fs/promises'] = fsOverrides
  const api = load('src/main/knowledge.ts', mocks)
  return { api, handlers }
}

test('encrypted archive round-trips without leaving plaintext on disk', async (t) => {
  const dir = createTempUserData(t)
  const secret = 'UNIQUE_RESUME_SECRET_PROJECT_42'

  const first = loadKnowledge(dir, createFakeSafeStorage({ available: true, asyncApi: true }))
  const created = await first.handlers.get('knowledge:create')(null, '简历', secret)
  assert.ok(created.id)

  const archiveFile = path.join(dir, 'knowledge.dat')
  assert.ok(fs.existsSync(archiveFile))
  assert.equal(fs.existsSync(path.join(dir, 'knowledge')), false)
  const raw = fs.readFileSync(archiveFile)
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'SPKB')
  assert.equal(raw.readUInt8(4), 1)
  assert.equal(raw.readUInt8(5), 1)
  assert.equal(raw.includes(Buffer.from(secret)), false)

  const second = loadKnowledge(dir, createFakeSafeStorage({ available: true, asyncApi: true }))
  const list = await second.handlers.get('knowledge:list')()
  assert.equal(list.length, 1)
  assert.equal(await second.handlers.get('knowledge:get-text')(null, created.id), secret)
  const prompt = await second.api.getKnowledgePrompt('screenshot')
  assert.ok(prompt.includes(secret))
})

test('falls back to compressed mode when safeStorage is unavailable', async (t) => {
  const dir = createTempUserData(t)
  const body = 'Fallback knowledge text'

  const first = loadKnowledge(dir, createFakeSafeStorage({ available: false }))
  const created = await first.handlers.get('knowledge:create')(null, '笔记', body)

  const raw = fs.readFileSync(path.join(dir, 'knowledge.dat'))
  assert.equal(raw.subarray(0, 4).toString('ascii'), 'SPKB')
  assert.equal(raw.readUInt8(5), 0)

  const second = loadKnowledge(dir, createFakeSafeStorage({ available: false }))
  assert.equal(await second.handlers.get('knowledge:get-text')(null, created.id), body)
})

test('corrupted archive backs up original file before falling back to empty knowledge base', async (t) => {
  const dir = createTempUserData(t)
  t.mock.method(console, 'error', () => {})
  fs.writeFileSync(path.join(dir, 'knowledge.dat'), Buffer.from('corrupt-bytes'))

  const mod = loadKnowledge(dir, createFakeSafeStorage({ available: true }))
  const list = await mod.handlers.get('knowledge:list')()
  assert.deepEqual(list, [])
  assert.equal(await mod.api.getKnowledgePrompt('conversation'), '')
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith('knowledge.dat.corrupt-'))
  assert.equal(backups.length, 1)
  assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf-8'), 'corrupt-bytes')
})

test('migrates legacy plaintext directory and removes it after verifying knowledge.dat', async (t) => {
  const dir = createTempUserData(t)
  const legacy = path.join(dir, 'knowledge')
  fs.mkdirSync(legacy, { recursive: true })
  const doc = {
    id: 'legacy-1',
    name: '旧简历',
    chars: 12,
    tokens: 6,
    modes: ['screenshot', 'conversation'],
    updatedAt: Date.now()
  }
  fs.writeFileSync(path.join(legacy, 'index.json'), JSON.stringify([doc]), 'utf-8')
  fs.writeFileSync(path.join(legacy, 'legacy-1.txt'), 'LEGACY_PLAIN_DATA', 'utf-8')

  const mod = loadKnowledge(dir, createFakeSafeStorage({ available: true }))
  const list = await mod.handlers.get('knowledge:list')()
  assert.equal(list.length, 1)
  assert.equal(await mod.handlers.get('knowledge:get-text')(null, 'legacy-1'), 'LEGACY_PLAIN_DATA')
  assert.ok(fs.existsSync(path.join(dir, 'knowledge.dat')))
  assert.equal(fs.existsSync(legacy), false)

  // Re-open from archive alone.
  const reloaded = loadKnowledge(dir, createFakeSafeStorage({ available: true }))
  assert.equal(
    await reloaded.handlers.get('knowledge:get-text')(null, 'legacy-1'),
    'LEGACY_PLAIN_DATA'
  )
})

test('preserves legacy plaintext directory if migration write fails', async (t) => {
  const dir = createTempUserData(t)
  t.mock.method(console, 'error', () => {})
  const legacy = path.join(dir, 'knowledge')
  fs.mkdirSync(legacy, { recursive: true })
  const doc = {
    id: 'legacy-2',
    name: '旧笔记',
    chars: 10,
    tokens: 5,
    modes: ['screenshot'],
    updatedAt: Date.now()
  }
  fs.writeFileSync(path.join(legacy, 'index.json'), JSON.stringify([doc]), 'utf-8')
  fs.writeFileSync(path.join(legacy, 'legacy-2.txt'), 'KEEP_ME_SAFE', 'utf-8')

  const fsp = require('fs/promises')
  const mod = loadKnowledge(dir, createFakeSafeStorage({ available: true }), {
    ...fsp,
    writeFile: async () => {
      throw new Error('disk full')
    }
  })
  const list = await mod.handlers.get('knowledge:list')()
  assert.equal(list.length, 1)
  assert.equal(fs.existsSync(path.join(legacy, 'index.json')), true)
  assert.equal(fs.readFileSync(path.join(legacy, 'legacy-2.txt'), 'utf-8'), 'KEEP_ME_SAFE')
})
