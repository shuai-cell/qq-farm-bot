import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const { createPinia, disposePinia } = require('pinia')
function makeStore(t, api, selection = { value: 'a' }) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => selection.value }
  t.after(() => { globalThis.localStorage = previous })
  const source = readFileSync(new URL('../src/stores/sweet-potato.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => id === '@/api' ? { __esModule: true, default: api, getApiErrorMessage: e => e?.message || 'error' } : id === '@/stores/account' ? { useAccountStore: () => ({ get currentAccountId() { return selection.value }, get currentAccount() { return { id: selection.value } } }) } : require(id), module, module.exports)
  return { store: module.exports.useSweetPotatoStore(pinia), pinia }
}
function snapshot(active = true) {
  const actions = Object.fromEntries(['claimSeed', 'share', 'sell', 'exchange', 'claimCommission'].map(key => [key, { enabled: true, available: true, availabilityKnown: true }]))
  return { activityId: '2026111707', title: '以薯换福', serverTime: 100, startTime: 10, endTime: 200, active, groupFound: true, queryState: null, bulletin: null, items: [], lands: [], catalog: [], summary: { bagItemKinds: 0, plantedLands: 0, matureLands: 0 }, evidence: { groupId: 'x', mainId: 'x', secondaryId: 'x', bulletinId: 'x', capturedPlantSeedId: 'x', capturedPlantReplyId: 'x', capturedPlantReplyName: 'x', capturedFruitId: 'x', capturedHoneyItemId: 'x', attribution: 'fixture' }, actions }
}
test('deduplicates refresh and rejects malformed DTO without inventing a snapshot', async t => {
  const requests = []
  const { store } = makeStore(t, { get: () => new Promise(resolve => requests.push(resolve)) })
  const first = store.refresh('a')
  const second = store.refresh('a')
  assert.equal(requests.length, 1)
  requests[0]({ data: { ok: true, data: snapshot() } })
  assert.equal(await first, true)
  assert.equal(await second, true)
  assert.equal(store.loaded, true)
  const malformed = makeStore(t, { get: async () => ({ data: { ok: true, data: { active: true } } }) }).store
  assert.equal(await malformed.refresh('a'), false)
  assert.match(malformed.error, /快照结构无效/)
  assert.equal(malformed.snapshot, null)
})
test('account switch clears state and ignores late old-account replies', async t => {
  const selection = { value: 'a' }
  const requests = []
  const { store } = makeStore(t, { get: (_url, options) => new Promise(resolve => requests.push({ id: options.headers['x-account-id'], resolve })) }, selection)
  const oldRequest = store.refresh('a')
  selection.value = 'b'
  store.selectAccount('b')
  const newRequest = store.refresh('b')
  requests[1].resolve({ data: { ok: true, data: snapshot() } })
  assert.equal(await newRequest, true)
  requests[0].resolve({ data: { ok: true, data: snapshot(false) } })
  assert.equal(await oldRequest, false)
  assert.equal(store.accountId, 'b')
  assert.equal(store.snapshot.active, true)
})
test('writes require server gate and refresh cannot race an in-flight mutation', async t => {
  let finishPost
  let getCount = 0
  const { store } = makeStore(t, {
    get: async () => { getCount++; return { data: { ok: true, data: snapshot() } } },
    post: () => new Promise(resolve => { finishPost = resolve }),
  })
  await store.refresh('a')
  store.snapshot.actions.claimSeed.available = false
  assert.equal(await store.operate('seed/claim'), false)
  store.snapshot.actions.claimSeed.available = true
  const mutation = store.operate('seed/claim')
  assert.equal(await store.refresh('a', true), false)
  assert.equal(getCount, 1)
  finishPost({ data: { ok: true, data: { success: true, snapshot: snapshot() } } })
  assert.equal(await mutation, true)
  assert.equal(store.pending, '')
})

test('getShopQuote and sell accept gid:ark_token share credentials', async t => {
  const calls = []
  const token = '00000000-0000-4000-8000-000000000001'
  const shareToken = `1000232620:${token}`
  const snap = { ...snapshot(), sweetPotato: { itemId: '1032', balance: '20', balanceKnown: true } }
  const { store } = makeStore(t, {
    get: async (url, config) => {
      calls.push(['GET', url, config?.params])
      if (url.endsWith('/shop')) {
        return { data: { ok: true, data: { gid: '1000232620', basePrice: '88', bonusPrice: '132', price: '220', remaining: '8000', canSell: true } } }
      }
      return { data: { ok: true, data: snap } }
    },
    post: async (url, body) => {
      calls.push(['POST', url, body])
      return { data: { ok: true, data: { success: true, snapshot: snap } } }
    },
  })
  await store.refresh('a')
  const quote = await store.getShopQuote(shareToken)
  assert.equal(quote.price, '220')
  assert.equal(quote.remaining, '8000')
  assert.equal(await store.operate('sell', { shareToken, count: 5 }), true)
  assert.deepEqual(calls.slice(1), [
    ['GET', '/api/activity-center/sweet-potato/shop', { shareToken }],
    ['POST', '/api/activity-center/sweet-potato/sell', { shareToken, count: 5 }],
  ])
  await assert.rejects(() => store.getShopQuote('1000232620:'), /gid:ark_token/)
})
