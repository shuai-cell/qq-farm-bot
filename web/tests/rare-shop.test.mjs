/* eslint-disable test/no-import-node-test -- Match the repository's node --test runner. */
/* eslint-disable no-new-func -- Run transpiled TS/SFC fixtures with isolated offline dependencies. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const vue = require('vue')
const { createPinia, defineStore, disposePinia } = require('pinia')
const { compileScript, parse } = require('vue/compiler-sfc')

function evaluate(source, mocks = {}) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }
  new Function('require', 'module', 'exports', outputText)(id => {
    if (id in mocks)
      return mocks[id]
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    if (id.startsWith('naive-ui/'))
      return {}
    return require(id)
  }, module, module.exports)
  return module.exports
}
function source(path) {
  return readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
}
const purchaseUtils = evaluate(source('utils/mall-purchase.ts'))
function ok(data) {
  return { data: { ok: true, data } }
}
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
function goods(id = 22) {
  return {
    id, name: '稀有商品', type: 0,
    rewards: [{ id: 29007, count: 1, name: '种子', image: '', rarity: 1 }],
    price: { id: 1002, count: 5, balance: 100, name: '点券', image: '', rarity: 0 },
    isFree: false, limit: { type: 0, bought: 2, max: 10, remaining: 8 },
    isLimited: true, discountText: '', isDiscounted: false, discountEndTime: 0,
    available: true, purchasable: true, purchaseStatus: 'available',
  }
}
function catalog(extra = {}) {
  return { shopId: 8, version: 17, slotType: 0, subSlotType: 0, serverTime: 1796486400000, refreshCountdown: 0, currencies: [], goods: [goods()], ...extra }
}
function purchased(next = catalog(), refreshRequired = !next) {
  return ok({ purchase: { goodsId: 22, count: 1, rewards: [{ id: 29007, count: 1, name: '种子' }] }, catalog: next, refreshRequired })
}

function makeStore(t, api) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const account = { value: 'a' }
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => account.value }
  t.after(() => { globalThis.localStorage = previous })
  const { useCommerceStore } = evaluate(source('stores/commerce.ts'), {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: value => value?.message || value?.error || 'error' },
  })
  return { store: useCommerceStore(pinia), account, pinia }
}

function setupPanel(t, context, initialProps = { slotType: 1, rareShop: true }) {
  const hooks = { mounted: [], unmounted: [] }
  const props = vue.reactive(initialProps)
  const accountStore = defineStore('rare-test-account', () => ({ currentAccountId: vue.ref(context.account.value) }))(context.pinia)
  const toasts = []
  const { descriptor } = parse(source('components/commerce/MallCatalogPanel.vue'))
  const script = compileScript(descriptor, { id: 'rare-panel-offline' }).content
  const component = evaluate(script, {
    'vue': { ...vue, onMounted: fn => hooks.mounted.push(fn), onUnmounted: fn => hooks.unmounted.push(fn) },
    'vue-router': { useRoute: () => ({ query: {} }) },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/commerce': { useCommerceStore: () => context.store },
    '@/stores/toast': { useToastStore: () => ({ success: text => toasts.push(text), error: text => toasts.push(text) }) },
    '@/utils/mall-purchase': purchaseUtils,
  }).default
  const scope = vue.effectScope()
  t.after(() => scope.stop())
  const bindings = scope.run(() => component.setup(props, { expose() {} }))
  return { bindings, hooks, props, toasts, select(id) { context.account.value = id; accountStore.currentAccountId = id } }
}

test('mall, props and rare reads use separate endpoints even with the same slot argument', async t => {
  const calls = []
  const context = makeStore(t, { get: async (url, options) => {
    calls.push({ url, options })
    return ok(catalog({ shopId: url.includes('rare') ? 8 : url.includes('props') ? 4 : undefined, slotType: url.includes('rare') ? 0 : 1 }))
  } })
  await context.store.fetchMall('a', 1)
  await context.store.fetchMall('a', 1, true)
  await context.store.fetchMall('a', 1, false, true)
  await context.store.fetchMall('a', 1)
  assert.deepEqual(calls.map(call => call.url), ['/api/game-mall', '/api/props-shop', '/api/rare-shop', '/api/game-mall'])
  assert.deepEqual(calls[0].options.params, { slotType: 1, subSlotType: 1 })
  assert.equal(calls[1].options.params, undefined)
  assert.equal(calls[2].options.params, undefined)
  assert.ok(calls.every(call => call.options.headers['x-account-id'] === 'a'))
})

test('rare purchase preserves per-item rewards and unit price and includes the current version', async t => {
  const calls = []
  const { store } = makeStore(t, {
    get: async () => ok(catalog()),
    post: async (url, body, options) => { calls.push({ url, body, options }); return purchased(catalog({ version: 18 })) },
  })
  await store.fetchMall('a', 1, false, true)
  assert.equal(await store.purchaseMall('a', store.mall.goods[0], 3), true)
  assert.deepEqual(calls[0], {
    url: '/api/rare-shop/purchase',
    body: { goodsId: 22, count: 3, expectedOffer: { version: 17, price: { id: 1002, count: 5 }, rewards: [{ id: 29007, count: 1 }] } },
    options: { headers: { 'x-account-id': 'a' }, skipErrorToast: true },
  })
  assert.equal(store.mall.version, 18)
})

test('ordinary and props purchase contracts keep their existing endpoint and request shape', async t => {
  for (const propsShop of [false, true]) {
    let sent
    const { store } = makeStore(t, {
      get: async () => ok(catalog({ shopId: propsShop ? 4 : undefined, slotType: 1 })),
      post: async (url, body) => { sent = { url, body }; return purchased() },
    })
    await store.fetchMall('a', 1, propsShop)
    assert.equal(await store.purchaseMall('a', store.mall.goods[0], 2), true)
    assert.equal(sent.url, propsShop ? '/api/props-shop/purchase' : '/api/game-mall/purchase')
    assert.deepEqual(sent.body.expectedPrice, { id: 1002, count: 5, rewards: [{ id: 29007, count: 1 }] })
    assert.equal(sent.body.slotType, 1)
    assert.equal(sent.body.count, 2)
    assert.equal('expectedOffer' in sent.body, propsShop)
    if (propsShop)
      assert.deepEqual(sent.body.expectedOffer, { price: { id: 1002, count: 5 }, rewards: [{ id: 29007, count: 1 }] })
  }
})

test('duplicate reads and purchase during a catalog read issue no extra request', async t => {
  const read = deferred()
  let gets = 0
  let posts = 0
  const { store } = makeStore(t, {
    get: () => { gets++; return read.promise },
    post: async () => { posts++; return purchased() },
  })
  const first = store.fetchMall('a', 1, false, true)
  await store.fetchMall('a', 1, false, true)
  assert.equal(gets, 1)
  assert.equal(await store.purchaseMall('a', goods(), 1), false)
  assert.equal(posts, 0)
  read.resolve(ok(catalog()))
  await first
  assert.equal(store.mallLoading, false)
})

test('purchase is single-flight and blocks background catalog refresh until it settles', async t => {
  const write = deferred()
  let gets = 0
  let posts = 0
  const { store } = makeStore(t, {
    get: async () => { gets++; return ok(catalog()) },
    post: () => { posts++; return write.promise },
  })
  await store.fetchMall('a', 1, false, true)
  const purchase = store.purchaseMall('a', store.mall.goods[0], 1)
  await store.fetchMall('a', 1, false, true)
  assert.equal(await store.purchaseMall('a', store.mall.goods[0], 1), false)
  assert.equal(gets, 1)
  assert.equal(posts, 1)
  assert.equal(store.purchasingGoodsId, 22)
  write.resolve(purchased(catalog({ version: 18 })))
  assert.equal(await purchase, true)
  assert.equal(store.purchasingGoodsId, null)
  await store.fetchMall('a', 1, false, true)
  assert.equal(gets, 2)
})

test('switching rare/props tabs clears goods and ignores obsolete successes and errors', async t => {
  const requests = []
  const { store } = makeStore(t, { get: url => new Promise(resolve => requests.push({ url, resolve })) })
  const initial = store.fetchMall('a', 1, false, true)
  requests[0].resolve(ok(catalog()))
  await initial
  const props = store.fetchMall('a', 1, true)
  assert.equal(store.mall, null)
  const rare = store.fetchMall('a', 1, false, true)
  requests[2].resolve(ok(catalog({ version: 19 })))
  await rare
  requests[1].resolve({ data: { ok: false, error: 'obsolete props error' } })
  await props
  assert.equal(store.mall.shopId, 8)
  assert.equal(store.mall.version, 19)
  assert.equal(store.error, '')
  assert.equal(store.mallLoading, false)
})

test('A-B-A account reads keep only the newest account session response', async t => {
  const requests = []
  const { store, account } = makeStore(t, { get: () => new Promise(resolve => requests.push(resolve)) })
  const old = store.fetchMall('a', 1, false, true)
  account.value = 'b'
  const other = store.fetchMall('b', 1, false, true)
  account.value = 'a'
  const current = store.fetchMall('a', 1, false, true)
  requests[2](ok(catalog({ version: 20 })))
  await current
  requests[0](ok(catalog({ version: 1 })))
  requests[1]({ data: { ok: false, error: 'obsolete account error' } })
  await Promise.all([old, other])
  assert.equal(store.mall.version, 20)
  assert.equal(store.error, '')
  assert.equal(store.mallLoading, false)
})

test('an old purchase cannot update catalog or messages after an account round trip', async t => {
  const write = deferred()
  const { store, account } = makeStore(t, { get: async () => ok(catalog({ version: 20 })), post: () => write.promise })
  await store.fetchMall('a', 1, false, true)
  const purchase = store.purchaseMall('a', store.mall.goods[0], 1)
  account.value = 'b'
  await store.fetchMall('b', 1, false, true)
  account.value = 'a'
  await store.fetchMall('a', 1, false, true)
  assert.equal(await store.purchaseMall('a', store.mall.goods[0], 1), false)
  write.resolve(purchased(catalog({ version: 1 })))
  assert.equal(await purchase, false)
  assert.equal(store.mall.version, 20)
  assert.equal(store.notice, '')
  assert.equal(store.error, '')
  assert.equal(store.purchasingGoodsId, null)
})

test('leaving the catalog invalidates pending reads and purchase errors without altering the new page', async t => {
  const read = deferred()
  const write = deferred()
  let first = true
  const { store } = makeStore(t, { get: async () => first ? (first = false, read.promise) : ok(catalog()), post: () => write.promise })
  const pending = store.fetchMall('a', 1, false, true)
  store.invalidateMallRequests()
  assert.equal(store.mallLoading, false)
  read.resolve(ok(catalog({ version: 1 })))
  await pending
  assert.equal(store.mall, null)
  await store.fetchMall('a', 1, false, true)
  const purchase = store.purchaseMall('a', store.mall.goods[0], 1)
  store.invalidateMallRequests()
  store.error = 'new page error'
  write.resolve({ data: { ok: false, error: 'obsolete purchase error' } })
  assert.equal(await purchase, false)
  assert.equal(store.error, 'new page error')
  assert.equal(store.notice, '')
})

test('reset invalidates an old purchase and retains its physical in-flight guard', async t => {
  const write = deferred()
  let posts = 0
  const { store } = makeStore(t, {
    get: async () => ok(catalog()),
    post: () => { posts++; return write.promise },
  })
  await store.fetchMall('a', 1, false, true)
  const purchase = store.purchaseMall('a', store.mall.goods[0], 1)
  store.reset()
  await store.fetchMall('a', 1, false, true)
  assert.equal(store.purchasingGoodsId, 22)
  assert.equal(await store.purchaseMall('a', store.mall.goods[0], 1), false)
  assert.equal(posts, 1)
  write.resolve(purchased())
  assert.equal(await purchase, false)
  assert.equal(store.notice, '')
  assert.equal(store.purchasingGoodsId, null)
})

test('successful purchase with refreshRequired blocks another purchase until a read succeeds', async t => {
  let posts = 0
  const { store } = makeStore(t, {
    get: async () => ok(catalog()),
    post: async () => { posts++; return purchased(catalog(), true) },
  })
  await store.fetchMall('a', 1, false, true)
  const selected = store.mall.goods[0]
  assert.equal(await store.purchaseMall('a', selected, 1), true)
  assert.equal(store.mall, null)
  assert.match(store.notice, /重新读取/)
  assert.equal(await store.purchaseMall('a', selected, 1), false)
  assert.equal(posts, 1)
  await store.fetchMall('a', 1, false, true)
  assert.ok(store.mall)
})

test('failed rare purchases invalidate the quote and require a successful read before another write', async (t) => {
  for (const failure of [
    { data: { ok: false, error: '购买回包与商品不一致，勿重复购买', errorCode: 'RARE_SHOP_RESULT_UNCONFIRMED' } },
    { data: { ok: false, error: '稀有商店货品已变化', errorCode: 'RARE_SHOP_OFFER_CHANGED' } },
    new Error('请求超时'),
  ]) {
    let posts = 0
    let readFails = false
    const { store } = makeStore(t, {
      get: async () => {
        if (readFails)
          throw new Error('读取失败')
        return ok(catalog())
      },
      post: async () => {
        posts++
        if (failure instanceof Error)
          throw failure
        return failure
      },
    })
    await store.fetchMall('a', 1, false, true)
    const selected = store.mall.goods[0]
    assert.equal(await store.purchaseMall('a', selected, 1), false)
    assert.equal(store.mall, null)
    assert.equal(store.error, failure instanceof Error ? failure.message : failure.data.error)
    assert.equal(store.notice, '')
    assert.equal(store.purchasingGoodsId, null)
    assert.equal(await store.purchaseMall('a', selected, 1), false)
    assert.equal(posts, 1)
    readFails = true
    await store.fetchMall('a', 1, false, true)
    assert.equal(await store.purchaseMall('a', selected, 1), false)
    assert.equal(posts, 1)
    readFails = false
    await store.fetchMall('a', 1, false, true)
    assert.ok(store.mall)
    await store.purchaseMall('a', store.mall.goods[0], 1)
    assert.equal(posts, 2)
  }
})

test('authoritative empty catalogs, read errors and no account remain different store states', async t => {
  let fail = false
  const { store, account } = makeStore(t, { get: async () => {
    if (fail)
      throw new Error('fixture offline')
    return ok(catalog({ goods: [] }))
  } })
  await store.fetchMall('a', 1, false, true)
  assert.deepEqual([...store.mall.goods], [])
  assert.equal(store.error, '')
  store.invalidateMallRequests()
  fail = true
  await store.fetchMall('a', 1, false, true)
  assert.equal(store.mall, null)
  assert.equal(store.error, 'fixture offline')
  account.value = ''
  await store.fetchMall('', 1, false, true)
  assert.equal(store.mall, null)
  assert.equal(store.error, '')
  assert.equal(store.mallLoading, false)
})

test('rare tab selection preserves other query fields and hash and stays locked during purchases', t => {
  const { store } = makeStore(t, {})
  const route = vue.reactive({ query: { tab: 'rare', category: 'pet-diary', other: ['x', 'y'] }, hash: '#goods' })
  const replacements = []
  const { descriptor } = parse(source('views/GameMall.vue'))
  const component = evaluate(compileScript(descriptor, { id: 'rare-tabs-offline' }).content, {
    'vue-router': { useRoute: () => route, useRouter: () => ({ replace: value => replacements.push(value) }) },
    '@/stores/commerce': { useCommerceStore: () => store },
  }).default
  const bindings = component.setup({}, { expose() {} })
  assert.equal(bindings.activeTab.value, 'rare')
  assert.ok(bindings.tabs.some(tab => tab.key === 'rare' && tab.label === '稀有商店'))
  bindings.selectTab('props')
  assert.deepEqual(replacements[0], { query: { tab: 'props', category: 'pet-diary', other: ['x', 'y'] }, hash: '#goods' })
  store.purchasingGoodsId = 22
  bindings.selectTab('mall')
  assert.equal(replacements.length, 1)
  store.purchasingGoodsId = null
  store.mysteryPurchasing = true
  bindings.selectTab('svip')
  assert.equal(replacements.length, 1)
})

test('rare panel hides unconfirmed countdown, labels normalized stock and clears old selections on account/tab changes', async t => {
  const context = makeStore(t, { get: async () => ok(catalog({ refreshCountdown: 999 })) })
  const panel = setupPanel(t, context)
  await context.store.fetchMall('a', 1, false, true)
  assert.equal(panel.bindings.shopStatus.value, '')
  assert.equal(panel.bindings.limitLabel(goods()), '本轮限购')
  panel.bindings.choose(context.store.mall.goods[0])
  assert.equal(panel.bindings.selected.value.id, 22)
  panel.select('b')
  assert.equal(panel.bindings.selected.value, null)
  assert.equal(context.store.mall, null)
  await vue.nextTick()
  await Promise.resolve()
  panel.bindings.choose(context.store.mall.goods[0])
  assert.equal(panel.bindings.selected.value.id, 22)
  panel.props.rareShop = false
  panel.props.propsShop = true
  await vue.nextTick()
  assert.equal(panel.bindings.selected.value, null)
})

test('panel ignores a pending purchase toast after account switch and its unmount invalidates reads', async t => {
  const write = deferred()
  const context = makeStore(t, { get: async () => ok(catalog()), post: () => write.promise })
  const panel = setupPanel(t, context)
  await context.store.fetchMall('a', 1, false, true)
  panel.bindings.choose(context.store.mall.goods[0])
  const purchase = panel.bindings.purchase(1)
  panel.bindings.load()
  panel.select('b')
  await vue.nextTick()
  write.resolve(purchased())
  await purchase
  assert.deepEqual(panel.toasts, [])
  panel.hooks.unmounted.forEach(fn => fn())
  assert.equal(context.store.mallLoading, false)
})
