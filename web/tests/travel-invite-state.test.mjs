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
