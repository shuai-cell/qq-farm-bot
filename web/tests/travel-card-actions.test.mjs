import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('../src/utils/travel-card-actions.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const exports = {}
new Function('require', 'exports', outputText)(require, exports)
const check = exports.travelCardAskBlockReason
const gift = exports.travelCardGiftBlockReason

test('赠送和同意索要仅在卡册可用、配额明确且可保留一张时开放', () => {
  const activity = { active: true, cardBookAvailable: true, cardQuota: { giveLeft: 1 } }
  const duplicate = { owned: true, count: 2 }
  assert.equal(gift(activity, duplicate), '')
  for (const count of [undefined, 0, 1, -1, 1.5])
    assert.match(gift(activity, { ...duplicate, count }), /保留/)
  assert.match(gift({ ...activity, cardBookAvailable: false }, duplicate), /刷新/)
  assert.match(gift({ ...activity, cardQuota: null }, duplicate), /尚未确认/)
  assert.match(gift({ ...activity, cardQuota: { giveLeft: 0 } }, duplicate), /已用完/)
})
const base = { active: true, cardBookAvailable: true, cardCapabilities: { askCard: false }, cardQuota: { askLeft: 1 } }
const card = { id: '7', owned: false }
const holder = { uid: '12345', count: 1 }

test('unknown capability fails closed with explicit unavailable reason', () => {
  assert.match(check(base, card, holder, { holdersKnown: true }), /尚未开放/)
  assert.match(check({ ...base, cardCapabilities: undefined }, card, holder, { holdersKnown: true }), /尚未开放/)
})

test('quota, holder-list errors, unknown list, and missing holders disable ask', () => {
  assert.match(check({ ...base, cardCapabilities: { askCard: true }, cardQuota: null }, card, holder, { holdersKnown: true }), /尚未确认/)
  assert.match(check({ ...base, cardCapabilities: { askCard: true } }, card, holder, { holderError: 'offline', holdersKnown: true }), /读取失败/)
  assert.match(check({ ...base, cardCapabilities: { askCard: true } }, card, holder), /确认好友持卡/)
  assert.match(check({ ...base, cardCapabilities: { askCard: true } }, card, undefined, { holdersKnown: true }), /请选择持有/)
})

test('request requires active collection, positive quota, and a loaded holder', () => {
  assert.equal(check({ ...base, cardCapabilities: { askCard: true } }, card, holder, { holdersKnown: true }), '')
  assert.match(check({ ...base, cardCapabilities: { askCard: true }, cardQuota: { askLeft: 0 } }, card, holder, { holdersKnown: true }), /用完/)
  assert.match(check({ ...base, active: false, cardCapabilities: { askCard: true } }, card, holder, { holdersKnown: true }), /未开放/)
})

function makeStore(t, snapshot, onPost) {
  const { createPinia, disposePinia } = require('pinia')
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const messages = []
  const posts = []
  const success = data => ({ data: { ok: true, data } })
  const api = {
    get: async path => success(path.endsWith('/holders')
      ? { holders: [holder], recipients: [holder, { uid: 'zero', count: 0 }] }
      : structuredClone(snapshot)),
    post: async (path, body) => {
      posts.push([path, body])
      return success(onPost?.() || {})
    },
  }
  const mocks = {
    '@/api': { __esModule: true, default: api },
    './toast': { useToastStore: () => ({ success: text => messages.push(text), error: text => messages.push(text) }) },
    '@/utils/travel-card-actions': exports,
  }
  const code = readFileSync(new URL('../src/stores/travel.ts', import.meta.url), 'utf8')
  const js = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = {}
  new Function('require', 'exports', js.outputText)(id => mocks[id] || require(id), module)
  return { store: module.useTravelStore(pinia), messages, posts }
}

test('索要仅显示持有者，已收录的卡可以赠给零持卡好友，跨账号禁止提交', async (t) => {
  const snapshot = { ...base, cardCapabilities: { askCard: true }, cardQuota: { askLeft: 1, giveLeft: 1 }, collection: { cards: [card] } }
  const { store, posts } = makeStore(t, snapshot)
  await store.load('a')
  await store.loadCardHolders('a', '7')
  assert.equal(store.cardHolders['7'].length, 1)
  await store.askCard('a', '7', holder.uid)
  snapshot.collection.cards = [{ ...card, owned: true, count: 2 }]
  await store.load('a', true)
  await store.loadCardHolders('a', '7')
  await store.giftCard('b', '7', 'zero')
  await store.giftCard('a', '7', 'zero')
  assert.deepEqual(posts, [
    ['/api/activity-center/travel/card/request', { cardId: '7', targetUid: holder.uid }],
    ['/api/activity-center/travel/card/gift', { cardId: '7', targetUid: 'zero' }],
  ])
})

test('同意返回 1050009 后重读卡册，保留一张并允许拒绝', async (t) => {
  const duplicate = { ...card, owned: true, count: 2 }
  const snapshot = { ...base, cardQuota: { giveLeft: 1 }, collection: { cards: [duplicate] }, cardInbox: { requests: [{ giftId: 'x', cardId: '7' }] } }
  const { store, posts } = makeStore(t, snapshot, () => {
    if (duplicate.count === 2) {
      duplicate.count = 1
      throw new Error('1050009')
    }
  })
  await store.load('a')
  await store.respondCard('a', 'x', true)
  assert.equal(store.activity.collection.cards[0].count, 1)
  await store.respondCard('a', 'x', true)
  await store.respondCard('a', 'x', false)
  assert.deepEqual(posts.map(([, body]) => body.accept), [true, false])
})

test('新卡已读只提交当前账号持有且未读的卡片，更新后不重复提交', async (t) => {
  const cards = [{ id: '1', owned: true, isNew: true }, { id: '2', owned: true }, { id: '3', owned: false, isNew: true }]
  const { store, posts } = makeStore(t, { ...base, collection: { cards } }, () => { cards[0].isNew = false })
  await store.load('a')
  await store.clearNewCards('b')
  await store.clearNewCards('a')
  await store.clearNewCards('a')
  assert.deepEqual(posts, [['/api/activity-center/travel/card/clear-new', { cardIds: ['1'] }]])
})

test('两档奖励只提交一次，插件抢先领取时不提示到账', async (t) => {
  const snapshot = { ...base, collection: { rewards: [{ state: 'claimable' }, { state: 'claimable' }] } }
  const { store, posts, messages } = makeStore(t, snapshot, () => {
    snapshot.collection.rewards.forEach(row => { row.state = 'claimed' })
    return { skipped: true, rewards: [] }
  })
  await store.load('a')
  await Promise.all([store.claimCardRewards('a'), store.claimCardRewards('a')])
  await store.claimCardRewards('a')
  assert.deepEqual(posts, [['/api/activity-center/travel/card/rewards/claim', {}]])
  assert.deepEqual(messages, ['当前没有可领取的搜集奖励'])
})

test('wait-friend copy enforces send-after-departure and strict one-hour boundary', () => {
  const ui = readFileSync(new URL('../src/components/plugins/TravelAutomationPlugin.vue', import.meta.url), 'utf8')
  assert.match(ui, /本人出发后发送/)
  assert.match(ui, /严格小于 1 小时/)
  assert.match(ui, /等于或超过 1 小时/)
  assert.match(ui, /travel_auto_wait_friend/)
})
