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
  const source = readFileSync(new URL('../src/stores/sweet-potato.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => id === '@/api' ? { __esModule: true, default: api, getApiErrorMessage: e => e?.message || 'error' } : id === '@/stores/account' ? { useAccountStore: () => ({ get currentAccountId() { return selection.value } }) } : require(id), module, module.exports)
  return { store: module.exports.useSweetPotatoStore(pinia), selection }
}
const entry = (limit = '10') => ({ index: 10, itemId: '80001', name: '化肥', nameKnown: true, price: '7000', status: 2,
  exchangeable: limit !== '0', limit, totalLimit: limit, exchangedCount: '0', remainingCount: limit,
  remainingCountKnown: true, exchangedToday: '0', image: '' })
const stockEntry = (totalLimit, exchangedCount) => {
  const remainingCount = String(Math.max(0, Number(totalLimit) - Number(exchangedCount)))
  return { ...entry(totalLimit), exchangedCount, remainingCount, exchangeable: remainingCount !== '0' }
}
function snapshot(goods = [entry()], extra = {}) {
  return { activityId: '2026111707', active: true, serverTime: 100, startTime: 10, endTime: 200,
    items: [], lands: [], catalog: goods, luckCoin: { balance: '100000', balanceKnown: true },
    actions: { exchange: { enabled: true, availabilityKnown: true, available: true } }, ...extra }
}
const ok = data => ({ data: { ok: true, data } })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }

test('snapshot refresh synchronizes displayed catalog, including authoritative empty inventory', async t => {
  let snap = snapshot()
  const { store } = makeStore(t, { get: async () => ok(snap) })
  await store.refresh('a')
  assert.equal(store.catalog[0].remainingCount, '10')
  assert.equal(store.catalogStale, false)
  assert.ok(store.catalogUpdatedAt > 0)
  snap = snapshot([])
  await store.refresh('a', true)
  assert.deepEqual([...store.catalog], [])
})

test('catalog refresh is single-flight, updates coin balance and never invents absent balance', async t => {
  const read = deferred()
  let calls = 0
  let next = () => read.promise
  const { store } = makeStore(t, { get: async url => {
    if (!url.endsWith('/catalog')) return ok(snapshot())
    calls++
    return next()
  } })
  await store.refresh('a')
  const first = store.loadCatalog()
  const second = store.loadCatalog()
  assert.equal(calls, 1)
  read.resolve(ok({ goods: [entry('3')], balance: '21000' }))
  assert.equal(await first, true)
  assert.equal(await second, true)
  assert.equal(store.catalog[0].remainingCount, '3')
  assert.equal(store.catalog[0].totalLimit, '3')
  assert.equal(store.snapshot.catalog[0].remainingCount, '3')
  assert.equal(store.snapshot.luckCoin.balance, '21000')
  next = async () => ok({ goods: [entry('2')], balance: null })
  await store.loadCatalog()
  assert.equal(store.snapshot.luckCoin.balance, '21000')
})

test('catalog failure preserves old inventory and blocks exchange until successful retry', async t => {
  let fail = true
  let posts = 0
  const { store } = makeStore(t, {
    get: async url => {
      if (!url.endsWith('/catalog')) return ok(snapshot())
      if (fail) throw new Error('catalog offline')
      return ok({ goods: [entry('4')], balance: '28000' })
    },
    post: async () => { posts++; return ok({ success: true, snapshot: snapshot([entry('3')]) }) },
  })
  await store.refresh('a')
  assert.equal(await store.loadCatalog(), false)
  assert.equal(store.catalog[0].limit, '10')
  assert.equal(store.catalogStale, true)
  assert.match(store.catalogError, /offline/)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), false)
  assert.equal(posts, 0)
  fail = false
  assert.equal(await store.loadCatalog(), true)
  assert.equal(store.catalogStale, false)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), true)
  assert.equal(posts, 1)
})

test('record and catalog requests do not block each other or share errors', async t => {
  const record = deferred()
  const { store } = makeStore(t, { get: async url => {
    if (url.endsWith('/records')) return record.promise
    if (url.endsWith('/catalog')) return ok({ goods: [entry('2')], balance: '14000' })
    return ok(snapshot())
  } })
  await store.refresh('a')
  const records = store.loadRecords()
  assert.equal(await store.loadCatalog(), true)
  assert.equal(store.catalog[0].limit, '2')
  record.resolve({ data: { ok: false } })
  assert.equal(await records, false)
  assert.equal(store.catalogError, '')
  assert.notEqual(store.recordsError, '')
  assert.equal(store.catalogStale, false)
})

test('late previous-account catalog replies cannot replace new inventory, including A-B-A', async t => {
  const oldRead = deferred()
  let catalogRead = 0
  const { store, selection } = makeStore(t, { get: async url => {
    if (url.endsWith('/catalog')) return ++catalogRead === 1 ? oldRead.promise : ok({ goods: [entry('4')] })
    return ok(snapshot())
  } })
  await store.refresh('a')
  const old = store.loadCatalog()
  selection.value = 'b'; store.selectAccount('b')
  await store.refresh('b')
  selection.value = 'a'; store.selectAccount('a')
  await store.refresh('a')
  await store.loadCatalog()
  oldRead.resolve(ok({ goods: [entry('99')], balance: '999999' }))
  assert.equal(await old, false)
  assert.equal(store.catalog[0].limit, '4')
  assert.equal(store.catalogLoading, false)
})

test('successful exchange fetches authoritative post-exchange catalog before resolving', async t => {
  const urls = []
  let catalogReads = 0
  const { store } = makeStore(t, {
    get: async url => {
      urls.push(url)
      if (url.endsWith('/catalog')) {
        catalogReads++
        return ok({ goods: [catalogReads === 1 ? stockEntry('28', '0') : stockEntry('28', '1')], balance: catalogReads === 1 ? '35000' : '28000' })
      }
      return ok(snapshot([stockEntry('28', catalogReads > 0 ? '1' : '0')]))
    },
    post: async () => ok({ success: true, snapshot: snapshot([stockEntry('28', '1')], { luckCoin: { balance: '28000', balanceKnown: true } }) }),
  })
  await store.refresh('a')
  assert.equal(await store.loadCatalog(), true)
  assert.equal(store.catalog[0].remainingCount, '28')
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), true)
  assert.equal(store.catalog[0].totalLimit, '28')
  assert.equal(store.catalog[0].exchangedCount, '1')
  assert.equal(store.catalog[0].remainingCount, '27')
  assert.equal(store.snapshot.catalog[0].remainingCount, '27')
  assert.equal(store.snapshot.luckCoin.balance, '28000')
  assert.equal(catalogReads, 2)
  assert.equal(store.catalogStale, false)
})

test('catalog server exchangeable=false survives refresh and blocks exchange with remaining stock', async t => {
  let posts = 0
  const goods = [{ ...entry('5'), exchangeable: false }]
  const { store } = makeStore(t, {
    get: async url => url.endsWith('/catalog') ? ok({ goods, balance: '35000' }) : ok(snapshot(goods)),
    post: async () => { posts++; return ok({ success: true }) },
  })
  await store.refresh('a')
  await store.loadCatalog()
  assert.equal(store.catalog[0].remainingCount, '5')
  assert.equal(store.catalog[0].exchangeable, false)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), false)
  assert.equal(posts, 0)
})

test('exhausted inventory disables a second exchange after the successful write refresh', async t => {
  let posts = 0
  const { store } = makeStore(t, {
    get: async url => url.endsWith('/catalog') ? ok({ goods: [stockEntry('50', '50')], balance: '100000' }) : ok(snapshot([stockEntry('50', '49')])),
    post: async () => { posts++; return ok({ success: true, snapshot: snapshot([stockEntry('50', '50')]) }) },
  })
  await store.refresh('a')
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), true)
  assert.equal(store.catalog[0].remainingCount, '0')
  assert.equal(store.catalog[0].exchangeable, false)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), false)
  assert.equal(posts, 1)
})

test('failed exchange marks directory stale and prevents a second write until refresh', async t => {
  let fail = true
  let posts = 0
  const { store } = makeStore(t, {
    get: async url => url.endsWith('/catalog') ? ok({ goods: [entry('5')], balance: '35000' }) : ok(snapshot()),
    post: async () => { posts++; return fail ? { data: { ok: false, error: 'exchange rejected' } } : ok({ success: true, snapshot: snapshot([entry('4')]) }) },
  })
  await store.refresh('a')
  assert.equal(await store.loadCatalog(), true)
  assert.equal(store.catalogStale, false)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), false)
  assert.equal(store.catalogStale, true)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), false)
  assert.equal(posts, 1)
  fail = false
  assert.equal(await store.loadCatalog(), true)
  assert.equal(await store.operate('exchange', { index: 10, count: 1 }), true)
  assert.equal(posts, 2)
})

test('background read is drained before mutation and cannot overwrite transaction balance', async t => {
  const record = deferred()
  let posts = 0
  const { store } = makeStore(t, {
    get: async url => url.endsWith('/records') ? record.promise : ok(snapshot()),
    post: async () => { posts++; return ok({ success: true, snapshot: snapshot([entry('2')]) }) },
  })
  await store.refresh('a')
  const read = store.loadRecords()
  const write = store.operate('exchange', { index: 10, count: 2 })
  assert.equal(posts, 0)
  assert.equal(await store.loadCatalog(), false)
  record.resolve(ok({ records: [] }))
  await read
  assert.equal(await write, true)
  assert.equal(posts, 1)
  assert.equal(store.catalog[0].limit, '2')
})

test('partial snapshot failure keeps old inventory as stale, malformed catalog does not clear it', async t => {
  let response = ok(snapshot())
  const { store } = makeStore(t, { get: async () => response })
  await store.refresh('a')
  response = ok(snapshot([], { errors: { catalog: 'rpc failed' } }))
  await store.refresh('a', true)
  assert.equal(store.catalog[0].limit, '10')
  assert.equal(store.catalogStale, true)
  response = ok({ goods: [{ index: 10 }], balance: 'bad' })
  assert.equal(await store.loadCatalog(), false)
  assert.equal(store.catalog[0].limit, '10')
  assert.match(store.catalogError, /结构无效/)
})

test('full refresh waits for ongoing catalog query and wins with newer snapshot', async t => {
  const catalogRead = deferred()
  let snapshots = 0
  const { store } = makeStore(t, { get: async url => {
    if (url.endsWith('/catalog')) return catalogRead.promise
    return ok(snapshot([entry(++snapshots === 1 ? '10' : '1')]))
  } })
  await store.refresh('a')
  const catalog = store.loadCatalog()
  const full = store.refresh('a', true)
  assert.equal(snapshots, 1)
  catalogRead.resolve(ok({ goods: [entry('5')], balance: null }))
  await catalog
  await full
  assert.equal(store.catalog[0].limit, '1')
})

test('inactive snapshot prevents catalog and record traffic', async t => {
  let gets = 0
  const { store } = makeStore(t, { get: async () => { gets++; return ok(snapshot([], { active: false })) } })
  await store.refresh('a')
  assert.equal(await store.loadCatalog(), false)
  assert.equal(await store.loadRecords(), false)
  assert.equal(gets, 1)
})
