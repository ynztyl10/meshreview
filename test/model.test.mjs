import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspectModel } from '../src/model.mjs'

const load = file => readFileSync(new URL('../examples/pocket/'+file, import.meta.url))
const camera = load('pocket.glb')
const manual = JSON.parse(load('parts.json'))

function edit(fn) {
  const end = 20 + camera.readUInt32LE(12)
  const g = JSON.parse(camera.subarray(20, end))
  fn(g)
  const json = Buffer.from(JSON.stringify(g))
  const pad = Buffer.alloc((4-json.length%4)%4, 32)
  const bytes = Buffer.concat([camera.subarray(0,20), json, pad, camera.subarray(end)])
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(json.length+pad.length,12)
  return bytes
}

test('auto and explicit modes bind the original mesh node indices', async () => {
  const copy = Buffer.concat([Buffer.alloc(8),camera])
  const bare = await inspectModel(copy.subarray(8))
  const bound = await inspectModel(camera, manual)
  assert.equal(bare.modelSha256,bound.modelSha256)
  assert.equal(bare.explicit,false)
  assert.equal(bare.manifestSha256,null)
  assert.equal(bound.explicit,true)
  assert.match(bound.manifestSha256,/^[a-f0-9]{64}$/)
  assert.equal(bound.parts.length,9)
  assert.deepEqual(bound.parts.map(p=>p.id),manual.steps.flatMap(s=>s.parts.map(p=>p.id)))
  assert.deepEqual(bound.parts.flatMap(p=>p.nodes),[1,2,3,4,5,6,7,8,9])
  const grouped = await inspectModel(camera,{parts:[{id:'Camera',node:0}],modelSha256:bare.modelSha256})
  assert.equal(grouped.parts[0].label,'Camera')
  assert.equal(grouped.parts[0].nodes.length,9)
  await assert.rejects(inspectModel(camera,{...manual,modelSha256:'0'.repeat(64)}), { code: 'MANIFEST_DIGEST' })
})

test('explicit plans require full unambiguous ownership', async () => {
  await assert.rejects(inspectModel(camera,{parts:['Glass@1']}), { code: 'MANIFEST_MISSING' })
  await assert.rejects(inspectModel(camera,{parts:['Pocket','Glass@1']}), { code: 'MANIFEST_NESTED' })
  await assert.rejects(inspectModel(camera,{parts:['Pocket','Pocket']}), { code: 'MANIFEST_ID' })
  await assert.rejects(inspectModel(camera,{parts:['Pocket',{id:'alt',node:0}]}), { code: 'MANIFEST_NODE' })
  await assert.rejects(inspectModel(camera,{parts:['missing']}), { code: 'MANIFEST_AMBIGUOUS' })
  const duplicated = edit(g=>{ g.nodes[2].name=g.nodes[1].name })
  await assert.rejects(inspectModel(duplicated,manual), { code: 'MANIFEST_AMBIGUOUS' })
  const auto = await inspectModel(duplicated)
  assert.equal(new Set(auto.parts.map(p=>p.id)).size,9)
  assert.equal(auto.parts.filter(p=>!p.stable).length,2)
  const indexed = await inspectModel(duplicated,{parts:auto.parts.map(p=>({id:p.id,node:p.nodes[0]}))})
  assert.equal(indexed.parts.length,9)
})

test('rejects malformed, ambiguous, external, compressed and dynamic inputs', async () => {
  await assert.rejects(inspectModel(camera.subarray(0,20)), { code: 'GLB_HEADER' })
  await assert.rejects(inspectModel(edit(g=>g.nodes[0].children.push(0))), { code: 'GLB_NODE_GRAPH' })
  await assert.rejects(inspectModel(edit(g=>g.buffers[0].uri='external.bin')), { code: 'GLB_EXTERNAL_BUFFER' })
  await assert.rejects(inspectModel(edit(g=>g.images=[{uri:'external.png'}])), { code: 'GLB_IMAGE' })
  await assert.rejects(inspectModel(edit(g=>g.animations=[{}])), { code: 'GLB_DYNAMIC' })
  await assert.rejects(inspectModel(edit(g=>g.accessors[0].count=1e12)), { code: 'GLB_ACCESSOR' })
  await assert.rejects(inspectModel(edit(g=>g.bufferViews[0].byteLength+=1e9)), { code: 'GLB_BUFFER_RANGE' })
  await assert.rejects(inspectModel(edit(g=>g.meshes[0].primitives[0].extensions={KHR_draco_mesh_compression:{}})), { code: 'GLB_EXTENSION' })
})

test('malformed extension declarations cannot become diagnostic arguments', async () => {
  for (const field of ['extensionsUsed','extensionsRequired']) {
    for (const value of [{}, 'invalid', [null], [''], [42], [{name:'sample'}]]) {
      await assert.rejects(inspectModel(edit(g=>g[field]=value)), {code:'GLB_EXTENSION_LIST'})
    }
  }
})
