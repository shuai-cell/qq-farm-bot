import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function fixture(apiOverrides = {}) {
  const calls = []
  const values = new Map([['current_account_id', 'A']])
  globalThis.localStorage = { getItem: key => values.get(key) || null }
  const response = { config: { enabled: true, helperAccountId: 'C', start: '09:00', end: '12:00', hasLink: true }, lastAttempt: null, running: false }
  const api = {
    get: async (...args) => { calls.push(['get', ...args]); return { data: { ok: true, data: response } } },
    post: async (...args) => { calls.push(['post', ...args]); return { data: { ok: true, data: { ...response, running: args[0].endsWith('/run') } } } },
    ...apiOverrides,
  }
  const imports = {
    pinia: { defineStore: (_id, factory) => factory },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (value, fallback) => value?.error || value?.message || fallback },
  }
  const { outputText } = ts.transpileModule(readFileSync(new URL('../src/stores/snow-share-automation.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, name => imports[name] || require(name))
  return { store: exports.useSnowShareAutomationStore(), calls, values }
}

test('loads server settings and saves explicitly selected B instead of guessing among accounts', async () => {
  const fixtureState = fixture()
  assert.equal(await fixtureState.store.load('A'), true)
  assert.equal(fixtureState.store.state.value.config.helperAccountId, 'C')
  assert.equal(fixtureState.store.state.value.config.hasLink, true)
  const config = { enabled: true, helperAccountId: 'B', start: '10:00', end: '11:00', url: '' }
  assert.equal(await fixtureState.store.save('A', config), true)
  assert.deepEqual(fixtureState.calls[1].slice(0, 3), ['post', '/api/plugins/snow-share/automation', config])
  assert.equal(fixtureState.calls[1][3].headers['x-account-id'], 'A')
  assert.equal(await fixtureState.store.run('A'), true)
  assert.equal(fixtureState.calls[2][1], '/api/plugins/snow-share/automation/run')
  assert.equal(fixtureState.store.state.value.running, true)
})

test('switching accounts blocks writes before sending and rejects delayed old results', async () => {
  let release
  const fixtureState = fixture({ get: () => new Promise(resolve => { release = resolve }) })
  const pending = fixtureState.store.load('A')
  fixtureState.values.set('current_account_id', 'C')
  assert.equal(await fixtureState.store.save('A', { enabled: true }), false)
  fixtureState.store.reset('C')
  release({ data: { ok: true, data: { config: { helperAccountId: 'B' } } } })
  assert.equal(await pending, false)
  assert.equal(fixtureState.store.state.value, null)
  assert.equal(fixtureState.store.loading.value, false)
  assert.equal(fixtureState.calls.length, 0)
})

test('overlapping commands do not submit duplicate writes and failures remain visible', async () => {
  let release
  const fixtureState = fixture({ post: () => new Promise(resolve => { release = resolve }) })
  await fixtureState.store.load('A')
  const pending = fixtureState.store.run('A')
  assert.equal(await fixtureState.store.run('A'), false)
  assert.equal(await fixtureState.store.save('A', {}), false)
  release({ data: { ok: false, error: 'B 账号已离线' } })
  assert.equal(await pending, false)
  assert.equal(fixtureState.store.error.value, 'B 账号已离线')
  assert.equal(fixtureState.store.saving.value, false)
})
