import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(read('../src/utils/snow-share.ts'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
})
const helper = {}
new Function('exports', outputText)(helper)
const { readSnowSettings, snowActive, snowDefaults, snowRewardStatus, takeReminder, validCard, validWindow } = helper
const at = date => Date.parse(`${date}+08:00`)

test('雪乡活动有效期与商城记录一致，包含最后一秒', () => {
  const { activityContext: gift } = JSON.parse(read('../../core/src/gameConfig/seed_images_named/snow-village-gift-2026-12-25-assets-manifest.json'))
  assert.equal(gift.id, 1065)
  const start = at(gift.start_time.replace(' ', 'T'))
  const end = at(gift.end_time.replace(' ', 'T'))
  assert.equal(snowActive(start - 1), false)
  assert.equal(snowActive(start), true)
  assert.equal(snowActive(end + 999), true)
  assert.equal(snowActive(end + 1000), false)
  assert.equal(snowActive(Number.NaN), false)
})

test('北京时间按账号每天一次：后台恢复、重载、重配、次日及过期', () => {
  const values = new Map()
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }
  const save = (key, patch) => values.set(key, JSON.stringify({ ...snowDefaults, enabled: true, ...patch }))
  const check = (key, local) => takeReminder(storage, key, at(local))
  assert.equal(check('a', '2026-12-25T10:15'), false)
  save('a')
  save('b')
  assert.equal(check('a', '2026-12-24T09:59'), false)
  assert.equal(check('a', '2026-12-25T08:59'), false)
  assert.equal(check('a', '2026-12-25T09:00'), true)
  assert.equal(check('b', '2026-12-25T10:15'), true)
  assert.equal(check('a', '2026-12-25T10:15'), false)
  save('a', { enabled: false })
  assert.equal(check('a', '2026-12-25T10:15'), false)
  save('a', { start: '10:00' })
  assert.equal(check('a', '2026-12-25T10:20'), false)
  assert.equal(check('a', '2026-12-26T12:00'), false)
  assert.equal(check('a', '2026-12-27T11:59'), true)
  assert.equal(check('b', '2027-01-11T09:00'), false)
  save('b', { start: '00:00', end: '00:05' })
  assert.equal(check('b', '2026-12-26T00:00'), true)
})

test('旧配置异常、跨日时段和非分享链接均不得启用错误行为', () => {
  assert.deepEqual(readSnowSettings('bad'), snowDefaults)
  assert.equal(validWindow({ start: '23:00', end: '01:00' }), false)
  assert.equal(validWindow({ start: '11:00', end: '11:00' }), false)
  assert.equal(validWindow({ start: '03:00', end: '25:00' }), false)
  assert.equal(validCard('https://m.q.qq.com/card?from=mall'), true)
  assert.equal(validCard('https://url.cn/example'), true)
  for (const url of ['javascript:alert(1)', 'http://qq.com', 'https://fakeqq.com', 'https://qq.com@bad.test', 'https://user@qq.com', 'https://gate-obt.nqf.qq.com/prod/ws', 'https://q.qq.com/?code=example'])
    assert.equal(validCard(url), false)
})

test('从商城读取资格，不把点击、空数据或付费商品视作可领', () => {
  const gift = { id: 1065, isFree: true, purchaseStatus: 'available', purchasable: true, price: { count: 0 } }
  assert.match(snowRewardStatus([{ ...gift, id: 1066 }]), /没有/)
  assert.equal(snowRewardStatus([{ ...gift, purchaseStatus: 'share_required' }]), '分享条件尚未达成')
  assert.equal(snowRewardStatus([gift]), '可领取')
  assert.equal(snowRewardStatus([{ ...gift, price: { count: 5 } }]), '暂不可领取')
  assert.equal(snowRewardStatus([{ ...gift, purchaseStatus: 'sold_out', limit: { type: 1, bought: 1, remaining: 0 } }]), '今日已领取')
})

test('提醒只在前台投递，切号、卸载、延迟拿锁及活动到期均清除旧提醒', async (t) => {
  const require = createRequire(import.meta.url)
  const { effectScope, reactive, ref, nextTick } = require('vue')
  const { createPinia, setActivePinia, disposePinia } = require('pinia')
  const pinia = createPinia()
  setActivePinia(pinia)
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    disposePinia(pinia)
  })
  const document = Object.assign(new EventTarget(), { hidden: true })
  let now = at('2026-12-26T10:15')
  const accounts = reactive({ currentAccount: { id: 'A', name: '甲' } })
  const values = new Map()
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }
  const notices = new Set()
  const pending = []
  const imports = {
    '@vueuse/core': { useStorage: (_, value) => ref(value), useEventListener() {} },
    'naive-ui': { useNotification: () => ({ info({ content }) {
      notices.add(content[0])
      return { destroy: () => notices.delete(content[0]) }
    } }) },
    'naive-ui/es/button': {},
    'vue-router': { useRouter: () => ({}) },
    '@/stores/account': { useAccountStore: () => accounts },
    '@/stores/user': { useUserStore: () => ({ username: 'test', isAdmin: true }) },
    '@/utils/snow-share': helper,
  }
  const { outputText } = ts.transpileModule(read('../src/components/plugins/useSnowShare.ts'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  })
  const plugin = {}
  new Function('exports', 'require', 'window', 'document', 'localStorage', 'navigator', 'Date', outputText)(
    plugin, name => imports[name] || require(name), {}, document, storage,
    { locks: { request: (key, callback) => pending.push(callback) } }, { now: () => now },
  )
  const store = plugin.useSnowShareStore()
  scope.run(() => plugin.useSnowShareReminder())
  const enable = () => store.save({ ...snowDefaults, enabled: true })
  const resume = () => document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(enable(), true)
  await nextTick()
  assert.equal(pending.length, 0)
  document.hidden = false
  resume()
  accounts.currentAccount = { id: 'B', name: '乙' }
  pending.shift()()
  assert.equal(notices.size, 0)
  assert.equal(store.settings.enabled, false)
  enable()
  await nextTick()
  pending.shift()()
  assert.deepEqual([...notices], ['乙'])
  store.archivedPlugins.push('snow-share')
  await nextTick()
  resume()
  assert.equal(notices.size, 0)
  assert.equal(pending.length, 0)
  store.archivedPlugins = []
  await nextTick()
  pending.shift()()
  assert.equal(notices.size, 0)
  accounts.currentAccount = { id: 'A', name: '甲' }
  await nextTick()
  pending.shift()()
  assert.deepEqual([...notices], ['甲'])
  now = at('2027-01-11T00:00')
  resume()
  await nextTick()
  assert.equal(notices.size, 0)
  assert.equal(readSnowSettings(storage.getItem(store.key)).enabled, false)
})
