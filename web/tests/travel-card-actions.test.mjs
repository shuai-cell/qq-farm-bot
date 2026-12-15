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

test('wait-friend copy enforces send-after-departure and strict one-hour boundary', () => {
  const ui = readFileSync(new URL('../src/components/plugins/TravelAutomationPlugin.vue', import.meta.url), 'utf8')
  assert.match(ui, /本人出发后发送/)
  assert.match(ui, /严格小于 1 小时/)
  assert.match(ui, /等于或超过 1 小时/)
  assert.match(ui, /travel_auto_wait_friend/)
})
