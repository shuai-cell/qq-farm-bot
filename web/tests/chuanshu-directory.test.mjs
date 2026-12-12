import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = path => readFileSync(resolve(root, path), 'utf8')
const readBytes = path => readFileSync(resolve(root, path))

test('川蜀纪行与千星游记使用独立活动绑定', () => {
  const registry = read('../core/src/services/activity-gameplay-registry.ts')
  const store = read('src/stores/activity-center.ts')
  const gameplay = read('src/components/activity/gameplays/index.ts')
  assert.match(registry, /detailTarget: 'chuanshu', priority: 1, activityIds: \(\) => \['2026122500', '2026122501'\]/)
  assert.match(store, /'sweet-potato' \| 'chuanshu'/)
  assert.match(store, /'sweet-potato', 'chuanshu'\]\.includes\(detailTarget\)/)
  assert.match(gameplay, /chuanshuGameplay/)
  assert.match(read('src/views/ActivityCenter.vue'), /selectedActivity === 'chuanshu'/)
})

test('川蜀活动目录保留完整活动时间且直达只渲染活动面板', () => {
  const page = read('src/views/activity-center/ActivityDirectoryPage.vue')
  assert.match(page, /1796954400000/)
  assert.match(page, /1799510399000/)
  assert.match(page, /activity\.gameplayKey === 'chuanshu' \? dateTimeFormatter/)
  assert.match(page, /gameplayKey === 'chuanshu'/)
  assert.match(read('src/views/ActivityCenter.vue'), /route\.query\.detail === 'chuanshu'/)
})

test('旅行活动静态素材和 SHA-256 映射与已入库文件一致', () => {
  const manifest = JSON.parse(read('public/activity/travel/assets-manifest.json'))
  assert.equal(manifest.assets.length, 110)
  assert.match(manifest.source, /cdn-resource\.nqf\.qq\.com/)
  for (const asset of manifest.assets) {
    const path = `public/activity/travel/${asset.file}`
    assert.ok(existsSync(resolve(root, path)), `${path} exists`)
    assert.equal(createHash('sha256').update(readBytes(path)).digest('hex'), asset.sha256, `${path} digest`)
    assert.match(asset.url, /^https:\/\/cdn-resource\.nqf\.qq\.com\//)
  }
})
