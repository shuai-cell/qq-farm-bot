import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function transpile(path) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, name => require(name))
  return exports
}

const helper = transpile('../src/utils/snow-share-flow.ts')

test('normalizes the snow share payload and keeps the share status explicit', () => {
  const state = helper.normalizeSnowShareFlowState({
    status: 'claimable',
    goodsId: 1065,
    share: { shareId: 31, shareStatus: 2, shareFreeCount: 1, shareOnly: true },
    isFree: true,
    price: { count: 0 },
    rewards: [{ id: 49003, count: 1, name: '愿望券', image: '/wish.png' }],
  })
  assert.equal(state.status, 'claimable')
  assert.equal(state.goodsId, 1065)
  assert.equal(state.shareId, 31)
  assert.equal(state.shareStatus, 2)
  assert.equal(state.shareOnly, true)
  assert.equal(state.price, 0)
  assert.equal(helper.canClaimSnowShare(state), true)
})

test('fails closed for a claimable non-snow product', () => {
  const state = helper.normalizeSnowShareFlowState({ status: 'claimable', goodsId: 1097 })
  assert.equal(helper.canClaimSnowShare(state), false)
  assert.equal(helper.snowShareClaimDisabledReason(state, true, true), '当前商品不是雪乡分享礼')
})

test('claim refuses an account switch before sending the write', async () => {
  const vue = require('vue')
  const piniaStores = new Map()
  const calls = []
  const api = {
    get: async () => ({ data: { ok: true, data: { status: 'claimable', goodsId: 1065, share: { shareId: 31, shareStatus: 2, shareFreeCount: 1, shareOnly: true } } } }),
    post: async (...args) => {
      calls.push(args)
      return { data: { ok: true, data: { status: 'claimed', goodsId: 1065, share: { shareId: 31, shareStatus: 3, shareFreeCount: 1, shareOnly: true } } } }
    },
  }
  const imports = {
    pinia: { defineStore: (id, factory) => () => {
      if (!piniaStores.has(id))
        piniaStores.set(id, factory())
      return piniaStores.get(id)
    } },
    vue,
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (value, fallback) => value?.message || fallback },
    '@/utils/snow-share-flow': { __esModule: true, ...helper },
  }
  const { outputText } = ts.transpileModule(readFileSync(new URL('../src/stores/snow-share-flow.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, name => imports[name] || require(name))
  const values = new Map([['current_account_id', 'A']])
  globalThis.localStorage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }
  const store = exports.useSnowShareFlowStore()
  await store.refresh('A')
  values.set('current_account_id', 'B')
  assert.equal(await store.claim('B'), false)
  assert.equal(calls.length, 0)
})
