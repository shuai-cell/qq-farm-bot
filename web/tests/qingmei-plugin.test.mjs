import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { effectScope, ref } = require('vue')
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
function compile(path, imports = {}) {
  const { outputText } = ts.transpileModule(read(path), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } })
  const exports = {}
  new Function('require', 'exports', outputText)(name => imports[name] || require(name), exports)
  return exports
}
const core = compile('../../core/src/config/qingmei-activity-window.ts')
const config = compile('../src/utils/qingmei-activity-window.ts', { '../../../core/src/config/qingmei-activity-window': core })
const settle = () => new Promise(resolve => setImmediate(resolve))
const off = { qingmei_auto_brew_min_fruit: 300, qingmei_auto_claim_seed: false, qingmei_auto_buy_coupon_seed: false, qingmei_auto_brew: false }
const on = { qingmei_auto_brew_min_fruit: 300, qingmei_auto_claim_seed: true, qingmei_auto_buy_coupon_seed: true, qingmei_auto_brew: true }
const result = (patch = {}) => ({ data: { ok: true, data: { automation: { ...off, ...patch } } } })
function mock(t, api) {
  const plugin = compile('../src/components/plugins/useQingMeiPlugin.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: e => e.message || e.error },
    '@/utils/qingmei-activity-window': config,
  })
  const clock = ref(1797573600)
  const scope = effectScope()
  const ui = scope.run(() => plugin.useQingMeiPlugin('A', () => clock.value))
  t.after(() => scope.stop())
  return { ui, clock }
}

test('开酿数量默认 300，拒绝空值，支持撤销并只提交当前账号的门槛', async t => {
  const calls = []
  const { ui } = mock(t, {
    get: async () => result(),
    post: async (_, body, options) => {
      calls.push([body.automation, options.headers])
      return result(body.automation)
    },
  })
  await settle()
  ui.draft.value.qingmei_auto_brew_min_fruit = null
  await ui.save()
  assert.match(ui.error.value, /正整数/)
  ui.revert()
  assert.equal(ui.draft.value.qingmei_auto_brew_min_fruit, 300)
  ui.draft.value.qingmei_auto_brew_min_fruit = 500
  await ui.save()
  assert.deepEqual(calls, [[{ qingmei_auto_brew_min_fruit: 500 }, { 'x-account-id': 'A' }]])
  assert.equal(ui.saved.value.qingmei_auto_brew_min_fruit, 500)
  assert.equal(ui.dirty.value, false)
})

test('琼酿配置只在插件中心，普通设置草稿排除整个插件', () => {
  assert.match(read('../src/views/PluginCenter.vue'), /<QingMeiAutomationPlugin/)
  assert.doesNotMatch(read('../src/components/settings/AutomationSettingsForm.vue'), /琼酿换万金|qingmei_auto_/)
  assert.match(read('../src/views/Settings.vue'), /!key.startsWith\('qingmei_auto_'\)/)
  assert.deepEqual(config.qingMeiConfig({}, 1797573600), off)
  assert.deepEqual(config.qingMeiConfig(on, 1797573599), off)
  assert.deepEqual(config.qingMeiConfig(on, 1797573600), on)
})

test('两阶段均含最后一秒，过期清除历史配置和草稿，禁止过期保存', async t => {
  const calls = []
  const { ui, clock } = mock(t, {
    get: async () => result(on),
    post: async (url, body, options) => {
      calls.push([url, body, options.headers])
      return result(body.automation)
    },
  })
  await settle()
  clock.value = 1798127999
  assert.deepEqual(ui.draft.value, on)
  ui.draft.value.qingmei_auto_claim_seed = false
  clock.value++
  assert.deepEqual(ui.saved.value, { ...off, qingmei_auto_brew: true })
  assert.equal(ui.dirty.value, false)
  clock.value = 1798214399
  ui.draft.value.qingmei_auto_brew = false
  await Promise.all([ui.save(), ui.save()])
  assert.deepEqual(calls, [['/api/settings/save', { automation: { qingmei_auto_brew: false } }, { 'x-account-id': 'A' }]])
  ui.draft.value.qingmei_auto_brew = true
  clock.value++
  await ui.save()
  assert.equal(calls.length, 1)
  assert.equal(ui.editable.value, false)
  assert.deepEqual(ui.draft.value, off)
})

test('换账号不接收迟到回包；读取不完整可重试，保存失败保留草稿，未确认单独提示', async t => {
  let finish
  let attempts = 0
  let writes = 0
  const { ui } = mock(t, {
    get: async (_, options) => {
      if (options.headers['x-account-id'] === 'A')
        return new Promise(resolve => finish = resolve)
      return ++attempts === 1 ? { data: { ok: true, data: { automation: {} } } } : result()
    },
    post: async (_, body, options) => {
      assert.equal(options.headers['x-account-id'], 'B')
      assert.deepEqual(body.automation, { qingmei_auto_buy_coupon_seed: true })
      if (++writes === 1)
        throw new Error('保存失败')
      return { data: { ...result(body.automation).data, ok: false, saved: true, unconfirmed: true } }
    },
  })
  ui.accountId.value = 'B'
  await settle()
  assert.match(ui.error.value, /完整/)
  assert.equal(ui.editable.value, false)
  await ui.load()
  finish(result(on))
  await settle()
  assert.deepEqual(ui.saved.value, off)
  ui.draft.value.qingmei_auto_buy_coupon_seed = true
  await ui.save()
  assert.match(ui.error.value, /保存失败/)
  assert.equal(ui.dirty.value, true)
  await ui.save()
  assert.match(ui.feedback.value, /尚未确认/)
  assert.equal(ui.dirty.value, false)
})
