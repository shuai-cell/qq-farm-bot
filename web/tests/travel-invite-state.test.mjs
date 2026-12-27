import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
function compile(path) {
  const { outputText } = ts.transpileModule(read(path), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } })
  const exports = {}
  new Function('require', 'exports', outputText)(require, exports)
  return exports
}

const invite = compile('../src/utils/travel-invite-state.ts')

test('接邀只提交宠物与邀请信息，邀请过期或刷新后失效时禁止出发', () => {
  const companion = { uid: '123456', inviteCode: 'test-invite' }
  const row = { ...companion, tripSeq: '92', state: 1, remainingSec: 20 }
  const join = (received, elapsed = 0) => invite.invitedTravelInput('90011', companion, received, elapsed)
  assert.deepEqual(join([row], 19), { dogId: '90011', companionUid: companion.uid, inviteCode: companion.inviteCode })
  assert.equal(join([row], 20), null)
  assert.equal(join([]), null)
  assert.equal(invite.invitedTravelInput('', companion, [row], 0), null)
  for (const patch of [{ state: 2 }, { tripSeq: '0' }, { inviteCode: 'changed' }, { uid: '234567' }])
    assert.equal(join([{ ...row, ...patch }]), null)
})

test('好友列表不再把 state=6 当作已同行', () => {
  assert.equal(invite.travelFriendStateLabel(1), '可邀请')
  assert.equal(invite.travelFriendStateLabel(3), '旅行中')
  assert.equal(invite.travelFriendStateLabel(4), '疲劳中')
  assert.equal(invite.travelFriendStateLabel(6), '不可邀请', '未开启同游活动的低等级好友长期 state=6，不能显示已同行')
  assert.equal(invite.travelFriendStateLabel(0), '不可邀请')
  assert.equal(invite.travelFriendStateLabel(99), '不可邀请')
  assert.doesNotMatch(invite.travelFriendStateLabel(6), /同行/)
  assert.match(invite.travelFriendUnavailableHint(6), /未开启同游活动|等级不足/)
  assert.doesNotMatch(invite.travelFriendUnavailableHint(6), /已同行|旅行中/)
})

test('同游好友列表与插件选项不再把 state=6 映射成已同行', () => {
  const tripTab = read('../src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  assert.match(tripTab, /from '@\/utils\/travel-invite-state'/)
  assert.doesNotMatch(tripTab, /COMPANION/)
  assert.doesNotMatch(tripTab, /return '已同行'/)
  const plugin = read('../src/components/plugins/TravelAutomationPlugin.vue')
  assert.doesNotMatch(plugin, /6:\s*'已同行'/)
  assert.match(plugin, /6:\s*'不可邀请'/)
})
