import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { effectScope, ref, nextTick } = require('vue')
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
function compile(path, imports = {}) {
  const { outputText } = ts.transpileModule(read(path), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } })
  const exports = {}
  new Function('require', 'exports', outputText)(name => imports[name] || require(name), exports)
  return exports
}
const config = compile('../../core/src/config/travel-activity-window.ts')
const current = config.TRAVEL_ACTIVITY_BEGIN_SEC + 10
const settle = () => new Promise(resolve => setImmediate(resolve))
function mock(t, api, running = false) {
  const previous = globalThis.document
  globalThis.document = Object.assign(new EventTarget(), { hidden: false })
  const plugin = compile('../src/components/plugins/useTravelPlugin.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: e => e.message || e.error || '读取失败' },
    '@/utils/travel-activity-window': config,
  })
  const scope = effectScope()
  const clock = ref(current)
  const ui = scope.run(() => plugin.useTravelPlugin('A', () => clock.value, () => running))
  t.after(() => {
    scope.stop()
    globalThis.document = previous
  })
  return { ui, clock }
}
const result = (patch = {}) => ({ data: { ok: true, data: { serverTime: current, automation: { ...config.travelPluginDefaults(), ...patch } } } })

test('宠物游历由插件中心加载，原自动控制页不再包含旅行策略', () => {
  const center = read('../src/views/PluginCenter.vue')
  assert.match(center, /<TravelAutomationPlugin/)
  assert.match(center, /<GiftCodeRedeem/)
  assert.doesNotMatch(read('../src/components/settings/AutomationSettingsForm.vue'), /TravelAutomation|travel_auto_/)
  assert.match(read('../src/views/Settings.vue'), /!key.startsWith\('travel_auto_'\)/)
})

test('离线账号保存仅发送插件字段，撤销还原数组，未确认回执与未保存分开', async t => {
  const calls = []
  const { ui } = mock(t, {
    get: async url => {
      assert.equal(url, '/api/settings')
      return result({ farm: true, travel_auto_invite_account_uids: ['12345'] })
    },
    post: async (url, body, options) => {
      calls.push([url, body, options.headers])
      return { data: { ...result(body.automation).data, ok: false, saved: true, unconfirmed: true } }
    },
  })
  await settle()
  ui.draft.value.travel_auto_invite_account_uids.push('23456')
  ui.revert()
  assert.deepEqual(ui.draft.value.travel_auto_invite_account_uids, ['12345'])
  ui.draft.value.travel_auto_enabled = true
  assert.equal(ui.draft.value.travel_auto_claim_card_rewards, false)
  ui.draft.value.travel_auto_claim_card_rewards = true
  ui.draft.value.travel_auto_strategy = 'idle'
  await Promise.all([ui.save(), ui.save()])
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '/api/settings/save')
  assert.equal(calls[0][2]['x-account-id'], 'A')
  assert.ok(Object.keys(calls[0][1].automation).every(key => key.startsWith('travel_auto_')))
  assert.equal(ui.saved.value.travel_auto_strategy, 'idle')
  assert.equal(ui.saved.value.travel_auto_claim_card_rewards, true)
  assert.equal(ui.dirty.value, false)
  assert.match(ui.feedback.value, /尚未确认/)
})

test('等待指定好友默认关闭、按账号保存，并从跨账号同步排除', async t => {
  const calls = []
  const { ui } = mock(t, {
    get: async () => result({ travel_auto_enabled: false }),
    post: async (_url, body, options) => {
      calls.push([options.headers['x-account-id'], body.automation])
      return result(body.automation)
    },
  })
  await settle()
  assert.equal(ui.draft.value.travel_auto_wait_friend, false)
  ui.draft.value.travel_auto_wait_friend = true
  assert.equal(ui.dirty.value, true)
  await ui.save()
  assert.equal(calls[0][1].travel_auto_wait_friend, true)
  assert.equal(ui.saved.value.travel_auto_wait_friend, true)
  assert.deepEqual(ui.dirty.value, false)
  assert.deepEqual(await ui.sync(['B']), [])
  assert.equal(calls[1][0], 'B')
  assert.equal('travel_auto_wait_friend' in calls[1][1], false)
})

test('A → B → A 切换时失效的加载不覆盖新草稿；失败重试不丢失更改', async t => {
  const requests = []
  const { ui } = mock(t, {
    get: () => new Promise(resolve => requests.push(resolve)),
    post: async () => { throw new Error('写入失败') },
  })
  ui.accountId.value = 'B'
  ui.accountId.value = 'A'
  requests[2](result({ travel_auto_strategy: 'smart' }))
  await settle()
  ui.draft.value.travel_auto_strategy = 'idle'
  requests[0](result({ travel_auto_strategy: 'speed' }))
  requests[1](result({ travel_auto_strategy: 'speed' }))
  await settle()
  await ui.save()
  assert.equal(ui.draft.value.travel_auto_strategy, 'idle')
  assert.equal(ui.saved.value.travel_auto_strategy, 'smart')
  assert.equal(ui.dirty.value, true)
  assert.match(ui.feedback.value, /写入失败/)
})

test('跨账号同步不复制启用、名单、同游、采购、消耗权限，窗口关闭后停止保存', async t => {
  const sent = []
  const { ui, clock } = mock(t, {
    get: async () => result({ travel_auto_enabled: true, travel_auto_invite: true, travel_auto_unlock_card_id: '1700001' }),
    post: async (_url, { automation }, options) => {
      sent.push([options.headers['x-account-id'], automation])
      return result(automation)
    },
  })
  await settle()
  assert.deepEqual(await ui.sync(['A', 'B', 'B']), [])
  assert.equal(sent.length, 1)
  assert.equal(sent[0][0], 'B')
  assert.equal(sent[0][1].travel_auto_claim_card_rewards, false)
  assert.ok(!Object.keys(sent[0][1]).some(key => /enabled|invite|join|buy|unlock/.test(key)))
  clock.value = config.TRAVEL_ACTIVITY_END_SEC + 1
  await nextTick()
  ui.draft.value.travel_auto_strategy = 'idle'
  await ui.save()
  assert.equal(sent.length, 1)
  assert.equal(ui.editable.value, false)
})

test('状态页只显示指定账号的旅行日志，隐藏和卸载时不请求', async t => {
  const visits = []
  const { ui } = mock(t, {
    get: async (url, options) => {
      visits.push(url)
      assert.equal(options.headers['x-account-id'], 'A')
      if (url === '/api/settings') return result()
      if (url === '/api/logs') return { data: { ok: true, data: [{ msg: 'other' }, { msg: '旅行', meta: { event: '宠物旅行自动' } }] } }
      return { data: { ok: true, data: { invites: {}, trip: {} } } }
    },
  }, true)
  await settle()
  ui.tab.value = 'status'
  await settle()
  assert.deepEqual(ui.logs.value.map(row => row.msg), ['旅行'])
  const count = visits.length
  document.hidden = true
  await ui.refresh()
  assert.equal(visits.length, count)
  document.hidden = false
  document.dispatchEvent(new Event('visibilitychange'))
  await settle()
  assert.equal(visits.length, count + 2)
})
