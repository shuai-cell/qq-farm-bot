import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('../src/utils/gift-code.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const module = { exports: {} }
// eslint-disable-next-line no-new-func
new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
const { createGiftCodeController, GIFT_CODE_PRESETS, GIFT_CODE_REQUEST_TIMEOUT } = module.exports
const ok = data => ({ data: { ok: true, data } })
const confirmed = code => ok({ status: 'confirmed', code, message: 'confirmed', mail: { id: 'giftcode_fixture_0', title: '礼包码奖励', sentAt: '2026-12-04T00:22:25+08:00' }, confirmationSource: 'notification' })
function deferred() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function harness(post) {
  let clock = 1000
  return createGiftCodeController({ post, now: () => ++clock, errorMessage: (value, fallback) => value?.response?.data?.error || value?.error || value?.message || fallback })
}

test('five presets retain exact text and original MOREFUN case', () => {
  assert.deepEqual([...GIFT_CODE_PRESETS], ['一起玩才MOREFUN', '来农场领金魔方', '来魔方转一转', '魔方16岁生日快乐', '魔方16周年感恩有你'])
})

test('missing or stopped account and empty code never send a request', async () => {
  let posts = 0
  const session = harness(async () => {
    posts++
    return confirmed('x')
  })
  session.activate('', false)
  assert.equal(await session.submit(), 'blocked')
  assert.match(session.state.validationError, /选择账号/)
  session.activate('a', false)
  session.setCode('口令')
  assert.equal(await session.submit(), 'blocked')
  assert.match(session.state.validationError, /未运行/)
  session.selectAccount('a', true)
  session.setCode('   ')
  assert.equal(await session.submit(), 'blocked')
  assert.match(session.state.validationError, /请输入/)
  assert.equal(posts, 0)
})

test('submission binds captured account, waits 60 seconds, preserves code case and confirms only mail evidence', async () => {
  const calls = []
  const session = harness(async (...args) => {
    calls.push(args)
    return confirmed('一起玩才MOREFUN')
  })
  session.activate('a', true)
  session.setCode('  一起玩才MOREFUN  ')
  assert.equal(await session.submit(), 'confirmed')
  const [url, body, options] = calls[0]
  assert.equal(url, '/api/plugins/gift-code/redeem')
  assert.deepEqual(body, { code: '一起玩才MOREFUN' })
  assert.deepEqual(options.headers, { 'x-account-id': 'a' })
  assert.equal(options.timeout, GIFT_CODE_REQUEST_TIMEOUT)
  assert.equal(options.timeout, 60000)
  assert.equal(options.skipErrorToast, true)
  assert.equal(options.signal.aborted, false)
  const record = session.currentAccount().history[0]
  assert.equal(record.mail.title, '礼包码奖励')
  assert.equal(record.mail.sentAt, '2026-12-04T00:22:25+08:00')
  assert.equal(record.confirmationSource, 'notification')
  assert.equal(session.state.busy, false)
  assert.ok(record.finishedAt >= record.startedAt)
  assert.equal(await session.submit(), 'blocked')
  assert.equal(calls.length, 1)
})

test('concurrent submit is single flight even when the input changes programmatically', async () => {
  const read = deferred()
  let posts = 0
  const session = harness(async () => {
    posts++
    return read.promise
  })
  session.activate('a', true)
  session.setCode('来魔方转一转')
  const first = session.submit()
  assert.equal(session.state.busy, true)
  assert.equal(session.currentAccount().history[0].status, 'submitting')
  session.setCode('另一个口令')
  assert.equal(session.currentAccount().draft, '来魔方转一转')
  assert.equal(await session.submit(), 'blocked')
  read.resolve(confirmed('来魔方转一转'))
  assert.equal(await first, 'confirmed')
  assert.equal(posts, 1)
})

test('acknowledgement, malformed payload, missing mail and mismatched code remain unconfirmed', async () => {
  const fixtures = [
    ok({ status: 'unconfirmed', code: '口令', message: '尚未检测到奖励邮件' }),
    ok({}),
    { data: { ok: true } },
    ok({ status: 'confirmed', code: '口令' }),
    ok({ status: 'confirmed', code: '口令', mail: { id: 'id', title: '' } }),
    confirmed('其他口令'),
  ]
  for (const response of fixtures) {
    const session = harness(async () => response)
    session.activate('a', true)
    session.setCode('口令')
    assert.equal(await session.submit(), 'unconfirmed')
    assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
    assert.equal(session.currentAccount().history[0].mail, undefined)
  }
})

test('gateway business failures stay failed in resolved and rejected HTTP responses', async () => {
  const actions = [
    async () => ({ data: { ok: false, error: '口令已兑换' } }),
    async () => { throw Object.assign(new Error('gateway'), { response: { data: { ok: false, error: '口令已兑换' } } }) },
  ]
  for (const post of actions) {
    const session = harness(post)
    session.activate('a', true)
    session.setCode('口令')
    assert.equal(await session.submit(), 'failed')
    assert.equal(session.currentAccount().history[0].message, '口令已兑换')
    assert.equal(session.currentAccount().history[0].mail, undefined)
  }
})

test('timeout and interrupted connection errors remain uncertain even when backend says ok false', async () => {
  for (const message of ['API Timeout', '请求超时', '连接中断', 'socket hang up', 'network error']) {
    for (const rejected of [false, true]) {
      const session = harness(async () => {
        const response = { data: { ok: false, error: message } }
        if (rejected)
          throw Object.assign(new Error(message), { response })
        return response
      })
      session.activate('a', true)
      session.setCode('口令')
      assert.equal(await session.submit(), 'unconfirmed', `${message} rejected=${rejected}`)
      assert.match(session.currentAccount().history[0].message, /可能已提交/)
      assert.equal(session.currentAccount().history[0].mail, undefined)
    }
  }
})

test('network timeout is uncertain and retry requires explicit confirmation', async () => {
  let posts = 0
  const session = harness(async () => {
    if (++posts === 1)
      throw new Error('timeout of 60000ms exceeded')
    return confirmed('口令')
  })
  session.activate('a', true)
  session.setCode('口令')
  assert.equal(await session.submit(), 'unconfirmed')
  assert.match(session.currentAccount().history[0].message, /可能已提交/)
  assert.equal(await session.submit(), 'blocked')
  assert.equal(posts, 1)
  assert.equal(await session.submit(true), 'confirmed')
  assert.equal(posts, 2)
})

test('A-B-A account changes isolate history and discard the original response', async () => {
  const old = deferred()
  let firstSignal
  const session = harness(async (_url, { code }, options) => {
    if (options.headers['x-account-id'] === 'a') {
      firstSignal = options.signal
      return old.promise
    }
    return confirmed(code)
  })
  session.activate('a', true)
  session.setCode('A口令')
  const original = session.submit()
  session.selectAccount('b', true)
  assert.equal(firstSignal.aborted, true)
  assert.equal(session.state.busy, false)
  assert.equal(session.currentAccount().draft, '')
  assert.equal(session.currentAccount().history.length, 0)
  session.setCode('B口令')
  assert.equal(await session.submit(), 'confirmed')
  assert.deepEqual(session.currentAccount().history.map(item => item.code), ['B口令'])
  session.selectAccount('a', true)
  assert.equal(session.currentAccount().draft, 'A口令')
  assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
  old.resolve(confirmed('A口令'))
  assert.equal(await original, 'stale')
  assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
  assert.equal(session.currentAccount().history[0].mail, undefined)
})

test('closing keeps an uncertain record, aborts waiting, and reopening never resends', async () => {
  const old = deferred()
  let posts = 0
  let signal
  const session = harness(async (_url, _body, options) => {
    posts++
    signal = options.signal
    return old.promise
  })
  session.activate('a', true)
  session.setCode('口令')
  const request = session.submit()
  session.close()
  assert.equal(signal.aborted, true)
  assert.equal(session.state.open, false)
  assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
  session.activate('a', true)
  assert.equal(posts, 1)
  old.resolve(confirmed('口令'))
  assert.equal(await request, 'stale')
  assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
  assert.equal(await session.submit(), 'blocked')
  assert.equal(posts, 1)
})

test('stopping the current account invalidates pending confirmation', async () => {
  const read = deferred()
  const session = harness(async () => read.promise)
  session.activate('a', true)
  session.setCode('口令')
  const request = session.submit()
  session.selectAccount('a', false)
  assert.equal(session.state.busy, false)
  assert.match(session.currentAccount().history[0].message, /账号已停止/)
  read.resolve(confirmed('口令'))
  assert.equal(await request, 'stale')
  assert.equal(session.currentAccount().history[0].status, 'unconfirmed')
})

test('per-account memory history retains only the latest 20 submissions', async () => {
  const session = harness(async () => ({ data: { ok: false, error: '口令无效' } }))
  session.activate('a', true)
  for (let index = 0; index < 23; index++) {
    session.setCode(`口令${index}`)
    assert.equal(await session.submit(), 'failed')
  }
  const history = session.currentAccount().history
  assert.equal(history.length, 20)
  assert.equal(history[0].code, '口令22')
  assert.equal(history[19].code, '口令3')
  assert.equal(new Set(history.map(item => item.id)).size, 20)
})

function shareHarness(t, post) {
  const { createPinia, defineStore, disposePinia } = require('pinia')
  const vue = require('vue')
  const pinia = createPinia()
  const account = defineStore('gift-code-share-fixture', () => {
    const currentAccountId = vue.ref('a')
    const running = vue.ref(true)
    const currentAccount = vue.computed(() => ({ running: running.value }))
    return { currentAccountId, running, currentAccount }
  })(pinia)
  const props = vue.reactive({ active: true })
  const scope = vue.effectScope()
  let unmount = () => {}
  const componentSource = readFileSync(new URL('../src/components/ShareLinkProbe.vue', import.meta.url), 'utf8')
  const script = componentSource.split('<script setup lang="ts">')[1].split('</script>')[0]
  const { outputText } = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const shareModule = { exports: {} }
  const imports = {
    '@/api': { __esModule: true, default: { post }, getApiErrorMessage: (value, fallback) => value?.error || value?.message || fallback },
    '@/stores/account': { useAccountStore: () => account },
    'vue': { ...vue, onUnmounted: (callback) => { unmount = callback } },
  }
  // Run the actual script and its Vue watches; only I/O and component lifecycle are fixtures.
  // eslint-disable-next-line no-new-func
  const execute = new Function('require', 'module', 'exports', 'defineProps', 'withDefaults', `${outputText}\nreturn { probe, sellToSelectedShop, classifyShareLink, candidates, selectedCandidate, shopQuote, saleResult, sellCount, canConfirmSell, busy, error, statusMessage, shareText, linkDetection, accountHint };`)
  const subject = scope.run(() => execute(id => imports[id] || require(id), shareModule, shareModule.exports, () => props, value => value))
  t.after(() => {
    unmount()
    scope.stop()
    disposePinia(pinia)
  })
  return { subject, account, props, componentSource }
}

const shareCandidate = { id: 'candidate-fixture', timestamp: '2026-12-04T00:20:00+08:00', maskedShopGid: '12***90' }
const shareQuote = { basePrice: '10', bonusPrice: '2', price: '12', priceKnown: true, remaining: '20', canSell: true }

test('share probe retains local classification, candidate selection, numeric limits and sale workflow', async (t) => {
  const calls = []
  const { subject: share, componentSource } = shareHarness(t, async (url, body, options) => {
    calls.push({ url, body, options })
    if (url.endsWith('/sell'))
      return ok({ sale: { count: '3', price: '12', total: '36', balance: '7', quota: '17' } })
    if (body.candidateId)
      return ok({ status: 'queried', candidate: shareCandidate, shop: shareQuote })
    return ok({ status: 'choose-candidate', candidates: [shareCandidate] })
  })
  share.shareText.value = '分享 https://m.q.qq.com/a/s/fixture'
  share.classifyShareLink()
  assert.equal(share.linkDetection.value.label, 'QQ 小程序分享短链')
  assert.equal(calls.length, 0)
  assert.match(componentSource, /:rows="3"/)
  assert.doesNotMatch(componentSource, /\bautosize\b/)
  assert.match(componentSource, /resize: vertical/)
  await share.probe()
  assert.equal(share.candidates.value.length, 1)
  assert.deepEqual(calls[0].body, {})
  await share.probe(shareCandidate.id)
  assert.deepEqual(calls[1].body, { candidateId: shareCandidate.id })
  assert.equal(share.shopQuote.value.price, '12')
  for (const count of ['0', '-1', '1.5', '21', '9223372036854775808', 'abc']) {
    share.sellCount.value = count
    assert.equal(share.canConfirmSell.value, false, count)
    await share.sellToSelectedShop()
  }
  assert.equal(calls.length, 2)
  share.sellCount.value = '3'
  assert.equal(share.canConfirmSell.value, true)
  await share.sellToSelectedShop()
  assert.deepEqual(calls[2].body, { candidateId: shareCandidate.id, count: '3' })
  assert.equal(share.saleResult.value.total, '36')
  assert.equal(share.shopQuote.value, null)
  assert.match(share.statusMessage.value, /出售完成/)
  for (const call of calls) {
    assert.deepEqual(call.options.headers, { 'x-account-id': 'a' })
    assert.equal(call.options.skipErrorToast, true)
    assert.equal('shareText' in call.body, false)
  }
})

test('share probe close and A-B-A switch discard stale results and abort local waiting', async (t) => {
  const old = deferred()
  let signal
  const { subject: share, account, props } = shareHarness(t, async (_url, _body, options) => {
    signal = options.signal
    return old.promise
  })
  const request = share.probe()
  props.active = false
  assert.equal(signal.aborted, true)
  assert.equal(share.busy.value, false)
  props.active = true
  account.currentAccountId = 'b'
  account.currentAccountId = 'a'
  old.resolve(ok({ status: 'queried', candidate: shareCandidate, shop: shareQuote }))
  await request
  assert.equal(share.shopQuote.value, null)
  assert.equal(share.saleResult.value, null)
  assert.equal(share.error.value, '')
})

test('share probe protects stopped accounts and clears uncertain sale quotes', async (t) => {
  let posts = 0
  let failSale = false
  const { subject: share, account } = shareHarness(t, async () => {
    posts++
    if (failSale)
      throw new Error('network timeout')
    return ok({ status: 'queried', candidate: shareCandidate, shop: shareQuote })
  })
  account.running = false
  await share.probe()
  assert.equal(posts, 0)
  assert.match(share.accountHint.value, /未运行/)
  account.running = true
  await share.probe()
  share.sellCount.value = '2'
  failSale = true
  await share.sellToSelectedShop()
  assert.equal(posts, 2)
  assert.equal(share.shopQuote.value, null)
  assert.equal(share.selectedCandidate.value, null)
  assert.equal(share.saleResult.value, null)
  assert.match(share.statusMessage.value, /出售结果未确认/)
})
