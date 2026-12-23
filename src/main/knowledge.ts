import { app, dialog, ipcMain, safeStorage } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'fs'
import { open, rename, rm, unlink, writeFile } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'crypto'
import { deflateSync, inflateSync } from 'zlib'
import { extractFileText, normalizeText } from './knowledge-parse'
import { dialogStartDir } from './settings'
import type { AppMode } from '../shared/api-profile'
import {
  estimateTokens,
  KNOWLEDGE_EXTENSIONS,
  type KnowledgeDoc,
  type KnowledgeImportResult,
  type KnowledgePatch
} from '../shared/knowledge'

/**
 * 资料库: reference material (resume, prepared Q&A, notes) put in front of a
 * mode's system prompt. Stored under userData as a single compressed archive
 * (`knowledge.dat`), encrypted with AES-256-GCM using a random 32-byte key
 * wrapped by Electron `safeStorage` when OS encryption is available.
 *
 * Legacy `userData/knowledge/` (`index.json` + `<id>.txt`) is automatically
 * migrated on first load and wiped only after the new archive is verified.
 */

const MAX_NAME_LENGTH = 40
const ARCHIVE_MAGIC = Buffer.from('SPKB', 'ascii')
const ARCHIVE_VERSION = 1
const MODE_COMPRESSED = 0
const MODE_ENCRYPTED = 1
const GCM_IV_BYTES = 12
const GCM_TAG_BYTES = 16
const KEY_BYTES = 32
const ZERO_CHUNK = Buffer.alloc(64 * 1024, 0)

interface ArchivePayload {
  docs: KnowledgeDoc[]
  texts: Record<string, string>
}

let docs: KnowledgeDoc[] | null = null
let loadPromise: Promise<KnowledgeDoc[]> | null = null
const texts = new Map<string, string>()

function userDataDir(): string {
  return app.getPath('userData')
}

function archivePath(): string {
  return join(userDataDir(), 'knowledge.dat')
}

function legacyDir(): string {
  return join(userDataDir(), 'knowledge')
}

const legacyIndexPath = () => join(legacyDir(), 'index.json')
const legacyTextPath = (id: string) => join(legacyDir(), `${id}.txt`)

async function isEncryptionAvailable(): Promise<boolean> {
  if (!safeStorage) return false
  try {
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      return await safeStorage.isAsyncEncryptionAvailable()
    }
    if (typeof safeStorage.isEncryptionAvailable === 'function') {
      return safeStorage.isEncryptionAvailable()
    }
  } catch {
    return false
  }
  return false
}

async function wrapKey(plainBase64: string): Promise<Buffer> {
  if (typeof safeStorage.encryptStringAsync === 'function') {
    return await safeStorage.encryptStringAsync(plainBase64)
  }
  return safeStorage.encryptString(plainBase64)
}

async function unwrapKey(wrapped: Buffer): Promise<string> {
  if (typeof safeStorage.decryptStringAsync === 'function') {
    const out = await safeStorage.decryptStringAsync(wrapped)
    return typeof out === 'string' ? out : out.result
  }
  return safeStorage.decryptString(wrapped)
}

async function encodeArchive(payload: ArchivePayload): Promise<Buffer> {
  const compressed = deflateSync(Buffer.from(JSON.stringify(payload), 'utf-8'))
  const header = Buffer.alloc(6)
  ARCHIVE_MAGIC.copy(header, 0)
  header.writeUInt8(ARCHIVE_VERSION, 4)

  if (await isEncryptionAvailable()) {
    try {
      const key = randomBytes(KEY_BYTES)
      const wrappedKey = await wrapKey(key.toString('base64'))
      const iv = randomBytes(GCM_IV_BYTES)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()])
      const authTag = cipher.getAuthTag()
      const keyLen = Buffer.alloc(4)
      keyLen.writeUInt32BE(wrappedKey.length, 0)
      header.writeUInt8(MODE_ENCRYPTED, 5)
      return Buffer.concat([header, keyLen, wrappedKey, iv, authTag, ciphertext])
    } catch (error) {
      console.warn('safeStorage encryption failed; falling back to compressed archive:', error)
    }
  }

  header.writeUInt8(MODE_COMPRESSED, 5)
  return Buffer.concat([header, compressed])
}

async function decodeArchive(raw: Buffer): Promise<ArchivePayload> {
  if (raw.length < 6) throw new Error('Archive header too short')
  if (!raw.subarray(0, 4).equals(ARCHIVE_MAGIC)) throw new Error('Invalid archive magic')
  const version = raw.readUInt8(4)
  if (version !== ARCHIVE_VERSION) throw new Error(`Unsupported archive version: ${version}`)
  const mode = raw.readUInt8(5)

  let compressed: Buffer
  if (mode === MODE_COMPRESSED) {
    compressed = raw.subarray(6)
  } else if (mode === MODE_ENCRYPTED) {
    let offset = 6
    if (raw.length < offset + 4) throw new Error('Truncated wrapped key length')
    const wrappedLen = raw.readUInt32BE(offset)
    offset += 4
    if (raw.length < offset + wrappedLen + GCM_IV_BYTES + GCM_TAG_BYTES) {
      throw new Error('Truncated encrypted archive')
    }
    const wrappedKey = raw.subarray(offset, offset + wrappedLen)
    offset += wrappedLen
    const iv = raw.subarray(offset, offset + GCM_IV_BYTES)
    offset += GCM_IV_BYTES
    const authTag = raw.subarray(offset, offset + GCM_TAG_BYTES)
    offset += GCM_TAG_BYTES
    const ciphertext = raw.subarray(offset)

    const keyBase64 = await unwrapKey(wrappedKey)
    const key = Buffer.from(keyBase64, 'base64')
    if (key.length !== KEY_BYTES) throw new Error('Invalid unwrapped key length')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(authTag)
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } else {
    throw new Error(`Unsupported archive mode: ${mode}`)
  }

  const parsed = JSON.parse(inflateSync(compressed).toString('utf-8')) as Partial<ArchivePayload>
  if (!Array.isArray(parsed?.docs) || !parsed.texts || typeof parsed.texts !== 'object') {
    throw new Error('Invalid archive payload')
  }
  return { docs: parsed.docs, texts: parsed.texts as Record<string, string> }
}

/** Write through a temporary file, so a crash never leaves half a file behind */
async function writeAtomicBinary(filePath: string, content: Buffer): Promise<void> {
  mkdirSync(dirname(filePath), { recursive: true })
  const temp = `${filePath}.tmp`
  await writeFile(temp, content)
  await rename(temp, filePath)
}

/** Writes run one after another, so a slow one never lands after a newer one */
let writing: Promise<void> = Promise.resolve()

function persist(task: () => Promise<void>): Promise<void> {
  const next = writing.then(task)
  writing = next.catch(() => {})
  return next.catch((error) => {
    console.error('Failed to save knowledge base:', error)
    throw error
  })
}

function snapshotPayload(): ArchivePayload {
  const currentDocs = docs ?? []
  const textMap: Record<string, string> = {}
  for (const doc of currentDocs) {
    const content = texts.get(doc.id)
    if (content !== undefined) textMap[doc.id] = content
  }
  return { docs: currentDocs.map((doc) => ({ ...doc })), texts: textMap }
}

async function writeArchiveNow(): Promise<void> {
  const encoded = await encodeArchive(snapshotPayload())
  await writeAtomicBinary(archivePath(), encoded)
}

function saveArchive(): Promise<void> {
  return persist(() => writeArchiveNow())
}

async function overwriteFileWithZeros(filePath: string): Promise<void> {
  let size = 0
  try {
    size = statSync(filePath).size
  } catch {
    return
  }
  if (size <= 0) return
  const handle = await open(filePath, 'r+')
  try {
    let remaining = size
    let position = 0
    while (remaining > 0) {
      const chunk = remaining >= ZERO_CHUNK.length ? ZERO_CHUNK : ZERO_CHUNK.subarray(0, remaining)
      await handle.write(chunk, 0, chunk.length, position)
      position += chunk.length
      remaining -= chunk.length
    }
  } finally {
    await handle.close()
  }
}

async function cleanupLegacyDir(): Promise<void> {
  const dir = legacyDir()
  if (!existsSync(dir)) return
  const entries = readdirSync(dir)
  for (const entry of entries) {
    const full = join(dir, entry)
    try {
      const st = statSync(full)
      if (st.isFile()) {
        await overwriteFileWithZeros(full)
        await unlink(full)
      }
    } catch (error) {
      console.error('Failed to wipe legacy knowledge file:', full, error)
    }
  }
  await rm(dir, { recursive: true, force: true }).catch(() => {})
}

function readLegacyStore(): { loadedDocs: KnowledgeDoc[]; loadedTexts: Map<string, string> } {
  const loadedDocs: KnowledgeDoc[] = []
  const loadedTexts = new Map<string, string>()
  const saved = JSON.parse(readFileSync(legacyIndexPath(), 'utf-8')) as KnowledgeDoc[]
  for (const doc of saved) {
    const file = legacyTextPath(doc.id)
    if (!existsSync(file)) continue
    loadedTexts.set(doc.id, readFileSync(file, 'utf-8'))
    loadedDocs.push(doc)
  }
  return { loadedDocs, loadedTexts }
}

/** The list and every text, read from disk (or migrated from legacy plaintext) on first use */
async function load(): Promise<KnowledgeDoc[]> {
  if (docs) return docs
  if (loadPromise) return loadPromise

  loadPromise = (async () => {
    const nextDocs: KnowledgeDoc[] = []
    texts.clear()
    try {
      const file = archivePath()
      if (existsSync(file)) {
        try {
          const decoded = await decodeArchive(readFileSync(file))
          for (const doc of decoded.docs) {
            const content = decoded.texts[doc.id]
            if (typeof content !== 'string') continue
            texts.set(doc.id, content)
            nextDocs.push(doc)
          }
          docs = nextDocs
          return docs
        } catch (decodeError) {
          // Back up the unreadable archive before falling back to empty so a later
          // save (or temporary OS keychain unavailability) never destroys user data.
          try {
            copyFileSync(file, `${file}.corrupt-${Date.now()}`)
          } catch {
            // Best-effort backup
          }
          throw decodeError
        }
      }

      if (existsSync(legacyIndexPath())) {
        const { loadedDocs, loadedTexts } = readLegacyStore()
        for (const [id, content] of loadedTexts) texts.set(id, content)
        docs = loadedDocs
        // Only wipe legacy plaintext after the new archive is written and verified non-empty.
        try {
          await saveArchive()
          if (existsSync(file) && statSync(file).size > 0) {
            await cleanupLegacyDir()
          }
        } catch (error) {
          console.error('Failed to migrate legacy knowledge base; keeping original files:', error)
        }
        return docs
      }
    } catch (error) {
      console.error('Failed to load knowledge base:', error)
      texts.clear()
    }
    docs = nextDocs
    return docs
  })().finally(() => {
    loadPromise = null
  })

  return loadPromise
}

function tidyName(name: string, fallback: string): string {
  return name.trim().slice(0, MAX_NAME_LENGTH) || fallback
}

function measure(text: string): Pick<KnowledgeDoc, 'chars' | 'tokens'> {
  return { chars: text.length, tokens: estimateTokens(text) }
}

async function addDoc(
  name: string,
  text: string,
  source?: { name: string; path: string }
): Promise<KnowledgeDoc> {
  const list = await load()
  const doc: KnowledgeDoc = {
    id: randomUUID(),
    name: tidyName(name, `资料${list.length + 1}`),
    ...(source ? { source: source.name, sourcePath: source.path } : {}),
    ...measure(text),
    // Most material (a resume, prepared answers) helps in both modes
    modes: ['screenshot', 'conversation'],
    updatedAt: Date.now()
  }
  texts.set(doc.id, text)
  list.push(doc)
  await saveArchive().catch(() => {})
  return doc
}

async function importFiles(paths: string[]): Promise<KnowledgeImportResult> {
  const result: KnowledgeImportResult = { added: [], failed: [] }
  for (const path of paths) {
    const fileName = basename(path)
    try {
      const text = await extractFileText(path)
      const name = basename(fileName, extname(fileName))
      result.added.push(await addDoc(name, text, { name: fileName, path }))
    } catch (error) {
      result.failed.push({
        name: fileName,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return result
}

async function updateDoc(id: string, patch: KnowledgePatch): Promise<KnowledgeDoc | null> {
  const doc = (await load()).find((d) => d.id === id)
  if (!doc) return null
  if (patch.name !== undefined) doc.name = tidyName(patch.name, doc.name)
  if (patch.modes) doc.modes = patch.modes.filter((m) => m === 'screenshot' || m === 'conversation')
  if (patch.text !== undefined) {
    const text = normalizeText(patch.text)
    texts.set(id, text)
    Object.assign(doc, measure(text))
  }
  doc.updatedAt = Date.now()
  await saveArchive().catch(() => {})
  return { ...doc }
}

/** Read the file it came from again; keeps its name and modes */
async function reimportDoc(id: string): Promise<{ doc?: KnowledgeDoc; error?: string }> {
  const doc = (await load()).find((d) => d.id === id)
  if (!doc?.sourcePath) return { error: '这份资料不是从文件导入的' }
  try {
    const text = await extractFileText(doc.sourcePath)
    return { doc: (await updateDoc(id, { text })) ?? undefined }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

async function removeDoc(id: string): Promise<void> {
  const list = await load()
  const index = list.findIndex((d) => d.id === id)
  if (index < 0) return
  list.splice(index, 1)
  texts.delete(id)
  await saveArchive().catch(() => {})
}

/**
 * The material a mode uses, as the opening of its system prompt. It goes before
 * the scene's prompt: a prefix that stays the same across requests (and across
 * scene switches) is what platforms cache, and the scene's format rules then
 * sit closer to the question.
 */
export async function getKnowledgePrompt(mode: AppMode): Promise<string> {
  const used = (await load()).filter((doc) => doc.modes.includes(mode) && texts.get(doc.id))
  if (used.length === 0) return ''

  const blocks = used.map(
    (doc) => `<资料 name="${doc.name.replaceAll('"', "'")}">\n${texts.get(doc.id)}\n</资料>`
  )
  return [
    '# 参考资料',
    '以下是用户本人提供的资料（如简历、准备好的问答、笔记、参考文档），每份放在一个 <资料> 标签里。作答时：',
    [
      '- 仅当问题涉及用户个人经历、项目细节或资料明确覆盖的内容时，以第一人称结合资料里的项目、数据和说法作答；',
      '- 资料里有与问题对应的现成回答时，以它为准，保留其要点和说法；',
      '- 遇到通用技术原理、八股或与资料无关的问题时，直接正面回答问题本身，不要强行关联简历或项目，也不要提及资料本身；',
      '- 分隔线之后的任务说明和输出格式要求优先于本节。'
    ].join('\n'),
    ...blocks,
    '---'
  ].join('\n\n')
}

ipcMain.handle('knowledge:list', async () => (await load()).map((doc) => ({ ...doc })))

ipcMain.handle('knowledge:get-text', async (_event, id: string) => {
  await load()
  return texts.get(id) ?? ''
})

/** Folder of the file-imported doc changed last, for the import dialog to open in */
async function lastImportDir(): Promise<string | undefined> {
  const [latest] = (await load())
    .filter((doc) => doc.sourcePath)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return dialogStartDir(latest?.sourcePath && dirname(latest.sourcePath))
}

ipcMain.handle('knowledge:pick-files', async () => {
  const result = await dialog.showOpenDialog({
    title: '导入资料',
    defaultPath: await lastImportDir(),
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF、Word、Markdown、TXT', extensions: KNOWLEDGE_EXTENSIONS }]
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return importFiles(result.filePaths)
})

ipcMain.handle('knowledge:import-files', (_event, paths: string[]) => importFiles(paths))

ipcMain.handle('knowledge:create', async (_event, name: string, text: string) => {
  const doc = await addDoc(name, normalizeText(text))
  return { ...doc }
})

ipcMain.handle('knowledge:update', (_event, id: string, patch: KnowledgePatch) =>
  updateDoc(id, patch)
)

ipcMain.handle('knowledge:reimport', (_event, id: string) => reimportDoc(id))

ipcMain.handle('knowledge:remove', (_event, id: string) => removeDoc(id))
