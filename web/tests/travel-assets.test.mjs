import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const project = new URL('../', import.meta.url)

async function json(path) {
  return JSON.parse(await readFile(new URL(path, project), 'utf8'))
}

test('川蜀纪行入库物品图片来源和摘要完整', async () => {
  const manifest = await json('../core/src/gameConfig/seed_images_named/travel-assets-manifest.json')
  const items = await json('../core/src/gameConfig/ItemInfo.json')
  const ids = new Set(manifest.records.map(record => record.outputId))
  assert.equal(manifest.source.package, '1112386029_3_bf968c0b46a897d084a1de0ed86e5072')
  assert.equal(ids.size, manifest.records.length)
  assert.equal(manifest.records.length, manifest.configuration[0].addedIds.length)
  assert.deepEqual([...ids].sort((a, b) => a - b), [...manifest.configuration[0].addedIds].sort((a, b) => a - b))

  for (const record of manifest.records) {
    const matching = items.filter(item => item.id === record.outputId)
    assert.equal(matching.length, 1, `ItemInfo ${record.outputId} must exist once`)
    assert.equal(matching[0].name, record.name)
    const bytes = await readFile(new URL(`../../core/src/gameConfig/seed_images_named/${record.file}`, import.meta.url))
    assert.equal(sha256(bytes), record.sha256, `${record.file} sha256`)
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
    assert.equal(bytes.readUInt32BE(16), record.width)
    assert.equal(bytes.readUInt32BE(20), record.height)
    assert.match(record.url, /^https:\/\/cdn-resource\.nqf\.qq\.com\//)
  }
})

test('川蜀纪行活动清单中的每个素材均存在且摘要匹配', async () => {
  const manifest = await json('../web/public/activity/travel/assets-manifest.json')
  for (const record of manifest.assets) {
    const bytes = await readFile(new URL(`../public/activity/travel/${record.file}`, import.meta.url))
    assert.equal(sha256(bytes), record.sha256, `${record.file} sha256`)
  }
})
