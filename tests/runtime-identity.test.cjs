const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const load = require('./load-source.cjs')

function makeMockApp({ name, appData, userData, sessionData = userData, mutateUserDataOnSetName = false }) {
  const paths = { appData, userData, sessionData }
  const calls = []
  const mockApp = {
    name,
    getPath(key) {
      return paths[key]
    },
    setName(nextName) {
      calls.push(['setName', nextName])
      mockApp.name = nextName
      if (mutateUserDataOnSetName) {
        paths.userData = path.join(paths.appData, nextName)
      }
    },
    setPath(key, nextPath) {
      calls.push(['setPath', key, nextPath])
      paths[key] = nextPath
    }
  }
  return { app: mockApp, paths, calls }
}

test('dev mode switches identity to QuickNotes without touching legacy folders', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quicknotes-id-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const appData = path.join(root, 'AppData')
  const legacyShiping = path.join(appData, 'shiping')
  const legacyInterview = path.join(appData, 'interview-coder-cn')
  fs.mkdirSync(legacyShiping, { recursive: true })
  fs.mkdirSync(legacyInterview, { recursive: true })
  fs.writeFileSync(path.join(legacyShiping, 'keep.txt'), 'shiping')
  fs.writeFileSync(path.join(legacyInterview, 'keep.txt'), 'interview')

  const { app, paths, calls } = makeMockApp({
    name: 'shiping',
    appData,
    userData: legacyShiping,
    sessionData: legacyShiping
  })
  const mod = load('src/main/runtime-identity.ts', { electron: { app: {} } })
  const target = path.join(appData, 'QuickNotes')

  const resolved = mod.configureRuntimeIdentity(app)

  assert.equal(resolved, target)
  assert.equal(app.name, 'QuickNotes')
  assert.equal(paths.userData, target)
  assert.equal(paths.sessionData, target)
  assert.deepEqual(calls, [
    ['setName', 'QuickNotes'],
    ['setPath', 'userData', target],
    ['setPath', 'sessionData', target]
  ])
  assert.equal(fs.readFileSync(path.join(legacyShiping, 'keep.txt'), 'utf8'), 'shiping')
  assert.equal(fs.readFileSync(path.join(legacyInterview, 'keep.txt'), 'utf8'), 'interview')
  assert.equal(fs.existsSync(target), false)
})

test('packaged mode is idempotent when already configured as QuickNotes', () => {
  const appData = path.join(os.tmpdir(), 'AppData-packaged')
  const target = path.join(appData, 'QuickNotes')
  const { app, paths, calls } = makeMockApp({
    name: 'QuickNotes',
    appData,
    userData: target,
    sessionData: target
  })
  const mod = load('src/main/runtime-identity.ts', { electron: { app: {} } })

  const resolved = mod.configureRuntimeIdentity(app)

  assert.equal(resolved, target)
  assert.equal(app.name, 'QuickNotes')
  assert.equal(paths.userData, target)
  assert.equal(paths.sessionData, target)
  assert.deepEqual(calls, [])
})

test('explicit --user-data-dir override is preserved even if setName mutates userData', () => {
  const appData = path.join(os.tmpdir(), 'AppData-override')
  const customDir = path.join(os.tmpdir(), 'custom-user-data')
  const { app, paths, calls } = makeMockApp({
    name: 'shiping',
    appData,
    userData: customDir,
    sessionData: customDir,
    mutateUserDataOnSetName: true
  })
  const mod = load('src/main/runtime-identity.ts', { electron: { app: {} } })

  const resolved = mod.configureRuntimeIdentity(app)

  assert.equal(resolved, customDir)
  assert.equal(app.name, 'QuickNotes')
  assert.equal(paths.userData, customDir)
  assert.deepEqual(calls, [
    ['setName', 'QuickNotes'],
    ['setPath', 'userData', customDir]
  ])
})

test('electron-builder.yml and dev-app-update.yml match QuickNotes runtime identity', () => {
  const builderYml = fs.readFileSync(path.resolve(__dirname, '../electron-builder.yml'), 'utf8')
  const devUpdateYml = fs.readFileSync(path.resolve(__dirname, '../dev-app-update.yml'), 'utf8')

  assert.match(builderYml, /^appId:\s*app\.quicknotes\.desktop\b/m)
  assert.match(builderYml, /^productName:\s*QuickNotes$/m)
  assert.match(builderYml, /^ {2}name:\s*QuickNotes$/m)
  assert.match(builderYml, /^ {2}description:\s*QuickNotes$/m)
  assert.match(builderYml, /^ {2}author:\r?\n {4}name:\s*QuickNotes$/m)
  assert.match(builderYml, /^ {2}executableName:\s*QuickNotes\b/m)
  assert.match(builderYml, /^ {2}legalTrademarks:\s*QuickNotes$/m)
  assert.match(builderYml, /^copyright:\s*Copyright © QuickNotes$/m)
  assert.match(builderYml, /^ {2}artifactName:\s*QuickNotes-\$\{version\}-setup\.\$\{ext\}$/m)
  assert.match(builderYml, /^ {2}artifactName:\s*QuickNotes-\$\{version\}-\$\{arch\}-mac\.\$\{ext\}$/m)
  assert.match(builderYml, /^ {2}artifactName:\s*QuickNotes-\$\{version\}-\$\{arch\}\.\$\{ext\}$/m)
  // The release job picks the installer up by name
  const release = fs.readFileSync(
    path.resolve(__dirname, '../.github/workflows/release.yml'),
    'utf8'
  )
  assert.match(release, /dist\/\*\*\/QuickNotes-\*\.exe$/m)
  assert.match(release, /dist\/\*\*\/QuickNotes-\*\.exe\.blockmap$/m)
  assert.match(devUpdateYml, /^updaterCacheDirName:\s*quicknotes-updater$/m)
})
