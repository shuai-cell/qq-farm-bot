import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const source = readFileSync(new URL('../src/utils/solar-calendar.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { resolveSolarTab, solarOrphanEvents, solarTabs } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`)
const resolve = (events, seasons, ...args) => resolveSolarTab(solarTabs(events, seasons), ...args)

const event = id => ({ id, name: `节令${id}` })
// 对应第 153 帧的 20 个事件；只有 16 个属于服务端季度。
const ALL_IDS = [101, 102, 103, 201, 202, 203, 204, 301, 302, 303, 304, 401, 402, 403, 404, 405, 406, 407, 408, 409]
const all = ALL_IDS.map(event)
const seasons = [
  { id: 2, name: '第二季度', eventIds: [101, 102], litCount: 2, totalCount: 2 },
  { id: 3, name: '第三季度', eventIds: [103, 201, 202, 203, 204, 301, 302, 303], litCount: 8, totalCount: 8 },
  { id: 4, name: '第四季度', eventIds: [304, 401, 402, 403, 404, 405], litCount: 5, totalCount: 6, rewards: [{ id: 2 }] },
]

test('orphan events get their own selectable tab only when they exist', () => {
  const tabs = solarTabs(all, seasons)
  assert.deepEqual(tabs.map(tab => tab.key), [2, 3, 4, 'other'])
  assert.equal(tabs[3].name, '其他节令')
  assert.deepEqual(tabs[3].events.map(item => item.id), [406, 407, 408, 409])
  assert.equal(tabs[3].season, null)
  const covered = solarTabs(all.filter(item => item.id <= 405), seasons)
  assert.deepEqual(covered.map(tab => tab.key), [2, 3, 4])
  assert.deepEqual(solarOrphanEvents(all, seasons).map(item => item.id), [406, 407, 408, 409])
  assert.deepEqual(solarOrphanEvents(all.filter(item => item.id <= 405), seasons), [])
})

test('season tabs keep quarter filtering while every server event stays reachable', () => {
  const tabs = solarTabs(all, seasons)
  assert.deepEqual(tabs[2].events.map(item => item.id), [304, 401, 402, 403, 404, 405])
  assert.deepEqual(tabs[0].events.map(item => item.id), [101, 102])
  const union = tabs.flatMap(tab => tab.events.map(item => item.id))
  assert.deepEqual([...union].sort((a, b) => a - b), [...ALL_IDS].sort((a, b) => a - b))
})

test('default tab prefers the group holding defaultEventId, including other events', () => {
  assert.equal(resolve(all, seasons, 0, 406), 'other')
  assert.equal(resolve(all, seasons, 0, 406, 401), 'other')
  assert.equal(resolve(all, seasons, 0, 402, 304), 4)
  assert.equal(resolve(all, seasons, 0, 304), 4)
  assert.equal(resolve(all, seasons, 0, 999, 401), 4)
  assert.equal(resolve(all, seasons, 0, undefined, undefined), 4)
})

test('valid manual tab selection survives silent refresh; stale selection falls back to default group', () => {
  assert.equal(resolve(all, seasons, 3, 406), 3)
  assert.equal(resolve(all, seasons, 4, 406), 4)
  assert.equal(resolve(all, seasons, 'other', 402), 'other')
  const covered = all.filter(item => item.id <= 405)
  assert.equal(resolve(covered, seasons, 'other', 402), 4)
  assert.equal(resolve(all, [seasons[2]], 3, 406), 'other')
})

test('quarter objects and progress values stay untouched; other tab carries no season rewards', () => {
  const before = JSON.stringify(seasons)
  const tabs = solarTabs(all, seasons)
  assert.equal(tabs[2].season, seasons[2])
  assert.equal(tabs[2].season.litCount, 5)
  assert.equal(tabs[2].season.totalCount, 6)
  assert.equal(JSON.stringify(seasons), before)
  assert.equal(tabs[3].season, null)
})

test('missing seasons, missing eventIds and string ids are handled without hiding events', () => {
  const noSeasons = solarTabs(all, [])
  assert.deepEqual(noSeasons.map(tab => tab.key), ['other'])
  assert.equal(noSeasons[0].events.length, all.length)
  assert.equal(resolve(all, [], 0, 401), 'other')
  assert.deepEqual(solarTabs([], seasons).map(tab => tab.events.length), [0, 0, 0])
  assert.deepEqual(solarTabs([], []), [])
  assert.equal(resolve([], [], 0, 0), 0)

  const mixedSeasons = [{ id: '4', name: '第四季度', eventIds: ['401', '402'] }, { id: 5, name: '第五季度', eventIds: null }]
  const mixedEvents = [{ id: '401' }, { id: 402 }, { id: 406 }, { id: 407 }]
  const tabs = solarTabs(mixedEvents, mixedSeasons)
  assert.deepEqual(tabs.map(tab => tab.key), [4, 5, 'other'])
  assert.deepEqual(tabs[0].events.map(item => item.id), ['401', 402])
  assert.deepEqual(tabs[1].events, [])
  assert.deepEqual(tabs[2].events.map(item => item.id), [406, 407])
  assert.equal(resolve(mixedEvents, mixedSeasons, 4, '407'), 4)
  assert.equal(resolve(mixedEvents, mixedSeasons, 0, '407'), 'other')
})
