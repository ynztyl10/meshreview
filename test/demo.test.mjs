import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { recolorPocket, reshapePocket } from '../src/demo.mjs'
import { inspectModel } from '../src/model.mjs'
import { compareModels } from '../src/diff.mjs'

const camera = readFileSync(new URL('../examples/pocket/pocket.glb', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../examples/pocket/parts.json', import.meta.url)))
const before = await inspectModel(camera, manifest)

test('heatmap demo edits the lens surface and optionally deforms the locked ring', async () => {
  for (const bulge of [false, true]) {
    const input = new Uint8Array(camera)
    const after = await inspectModel(reshapePocket(input, bulge), manifest)
    assert.deepEqual(Buffer.from(input), camera)
    const result = await compareModels(before, after, ['Glass@1'])
    assert.deepEqual(result.unexpected, bulge ? ['Ring@1'] : [])
    assert.deepEqual(result.changed.map(c => c.id).sort(), bulge ? ['Glass@1', 'Ring@1'] : ['Glass@1'])
    for (const { fields } of result.changed) assert.deepEqual(fields, ['geometry'])
  }
})

test('demo changes only the glass and leaves the source ArrayBuffer untouched', async () => {
  const bytes = new Uint8Array(camera).buffer
  const revised = recolorPocket(bytes)
  assert.ok(revised instanceof ArrayBuffer)
  assert.deepEqual(Buffer.from(bytes), camera)
  const after = await inspectModel(revised, manifest)
  const result = await compareModels(before, after, ['Glass@1'])
  assert.equal(result.ok, true)
  assert.deepEqual(result.changed, [{id:'Glass@1', fields:['material']}])
})

test('demo flags the extra ring change when only the glass is allowed', async () => {
  const bytes = Buffer.concat([Buffer.alloc(5), camera]).subarray(5)
  const revised = recolorPocket(bytes, true)
  assert.deepEqual(bytes, camera)
  const after = await inspectModel(revised, manifest)
  const result = await compareModels(before, after, ['Glass@1'])
  assert.equal(result.ok, false)
  assert.deepEqual(result.unexpected, ['Ring@1'])
  assert.deepEqual(result.changed, [
    {id:'Ring@1', fields:['material']}, {id:'Glass@1', fields:['material']}
  ])
})
