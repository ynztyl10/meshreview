import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inspectModel } from '../src/model.mjs'
import { compareModels, hash } from '../src/diff.mjs'

// Two copies of one triangle share a material. Each has its own position stream.
function fixture(edit = () => {}) {
  const pos = Buffer.from(new Float32Array([0,0,0,1,0,0,0,1,0]).buffer)
  const bin = Buffer.concat([pos,pos,Buffer.from([0,1,2,0])])
  const g = {
    asset:{version:'2.0'},scenes:[{nodes:[0]}],
    nodes:[{name:'group',children:[1,2]},{name:'A',mesh:0},{name:'B',mesh:1}],
    buffers:[{byteLength:bin.length}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:3}],
    accessors:[0,1].map(bufferView=>({bufferView,componentType:5126,count:3,type:'VEC3'}))
      .concat({bufferView:2,componentType:5121,count:3,type:'SCALAR'}),
    meshes:[0,1].map(i=>({primitives:[{attributes:{POSITION:i},indices:2,material:0}]})),
    materials:[{pbrMetallicRoughness:{baseColorFactor:[1,0,0,1]}}]
  }
  edit(g,bin)
  return glb(g,bin)
}

function glb(g,bin) {
  const bytes = Buffer.from(JSON.stringify(g))
  const padding = Buffer.alloc((4-bytes.length%4)%4,32)
  const j = bytes.length+padding.length
  const words = arr=>Buffer.from(new Uint32Array(arr).buffer)
  return Buffer.concat([words([0x46546c67,2,28+j+bin.length,j,0x4e4f534a]),bytes,padding,words([bin.length,0x004e4942]),bin])
}
const inspect = edit => inspectModel(fixture(edit))

test('position bounds must match the decoded values at float32 precision', async () => {
  const bounded = (min,max) => inspect((g,bin) => {
    bin.writeFloatLE(.1,12)
    Object.assign(g.accessors[0],{min,max})
  })
  const low = [0,0,0], high = [.1,1,0]
  await bounded(low,high)
  for (const invalid of [null, undefined, [0,0], ['0',0,0]]) {
    await assert.rejects(bounded(invalid,high), { code: 'GLB_BOUNDS_INVALID' })
  }
  for (const invalid of [[0,0,1], [-1,0,0]]) {
    await assert.rejects(bounded(invalid,high), { code: 'GLB_BOUNDS_MISMATCH' })
  }
  await assert.rejects(bounded(low,[.2,1,0]), { code: 'GLB_BOUNDS_MISMATCH' })
})

test('quantized bounds use raw signed values and ignore interleaved padding', async () => {
  const quantized = min => inspect((g,bin) => {
    g.extensionsUsed = ['KHR_mesh_quantization']
    g.bufferViews[0].byteStride = 8
    Object.assign(g.accessors[0], {componentType:5122,normalized:true,min,max:[4,5,6]})
    bin.set(new Uint8Array(new Int16Array([-1,-2,-3,99, 4,5,6,99, 0,0,0,99]).buffer))
  })
  await quantized([-1,-2,-3])
  await assert.rejects(quantized([-1,-2,-3.1]), { code: 'GLB_BOUNDS_MISMATCH' })
})

// Two pieces share interleaved position and color streams, but normally draw
// disjoint triangles. Both sets of indices address the original six rows.
function sharedModel({z=0, red=0, overlap=false, reverse=false, unused=false}={}) {
  const rows = [[0,0,z],[1,0,0],[0,1,0],[3,0,0],[4,0,0],[3,1,0]]
  if (unused) rows.push([2,0,0])
  const length = rows.length*16, bin = Buffer.alloc(length+8)
  rows.forEach((xyz,i) => xyz.forEach((value,k) => bin.writeFloatLE(value,i*16+k*4)))
  bin[12] = red
  bin.set([0,1,2,0,overlap?0:3,reverse?5:4,reverse?4:5,0],length)
  const g = {
    asset:{version:'2.0'}, scenes:[{nodes:[0,1]}], nodes:[{name:'A',mesh:0},{name:'B',mesh:1}],
    buffers:[{byteLength:bin.length}],
    bufferViews:[{buffer:0,byteLength:length,byteStride:16},{buffer:0,byteOffset:length,byteLength:8}],
    accessors:[
      {bufferView:0,type:'VEC3',componentType:5126,count:rows.length,min:[0,0,0],max:[4,1,z]},
      {bufferView:0,byteOffset:12,type:'VEC4',componentType:5121,normalized:true,count:rows.length},
      ...[0,4].map(byteOffset=>({bufferView:1,byteOffset,type:'SCALAR',componentType:5121,count:3}))
    ],
    meshes:[2,3].map(indices=>({primitives:[{attributes:{POSITION:0,COLOR_0:1},indices}]}))
  }
  return inspectModel(glb(g,bin),{parts:['A','B']})
}

test('indexed parts fingerprint only the vertices they reference across all attributes', async () => {
  const base = await sharedModel()
  for (const edit of [{z:.25},{red:255}]) {
    const result = await compareModels(base,await sharedModel(edit),['A'])
    assert.deepEqual(result,{ok:true,changed:[{id:'A',fields:['geometry']}],unexpected:[],uncertain:[]})
    const both = await compareModels(await sharedModel({overlap:true}),await sharedModel({overlap:true,...edit}),['A'])
    assert.deepEqual(both.unexpected,['B'])
  }
  assert.deepEqual((await compareModels(base,await sharedModel({unused:true}))).changed,[])
  assert.deepEqual((await compareModels(base,await sharedModel({reverse:true}),['A'])).unexpected,['B'])
})

test('position validation reads offset and stride, ignoring interleaved padding', async () => {
  const interleaved = z => fixture((g,bin) => {
    g.bufferViews[0] = {buffer:0, byteLength:48, byteStride:16}
    g.accessors[0].byteOffset = 4
    g.accessors[1] = {...g.accessors[0]}
    // Each row starts with unused bytes. The last component is outside the first 36 bytes.
    for (let i=0;i<3;i++) bin.writeFloatLE(NaN,16*i)
    bin.writeFloatLE(z,44)
  })
  await inspectModel(interleaved(0))
  await assert.rejects(inspectModel(interleaved(-Infinity)), { code: 'GLB_NONFINITE' })
})

test('interleaved positions must fit the complete rows read by GLTFLoader', async () => {
  const rows = (offset, length) => inspect(g => {
    g.bufferViews[0] = {buffer:0, byteLength:length, byteStride:16}
    g.accessors[0].byteOffset = offset
  })
  await rows(0, 48)
  await rows(20, 64) // start in the second row, after four bytes of padding
  await assert.rejects(rows(0, 44), { code: 'GLB_STRIDE' })
  await assert.rejects(rows(8, 56), { code: 'GLB_STRIDE' })
})

test('positions must be aligned VEC3 floats or use mesh quantization', async () => {
  await assert.rejects(inspect(g => { g.accessors[0].normalized = true }), { code: 'GLB_ATTRIBUTE_TYPE' })
  await assert.rejects(inspect(g => { g.accessors[0].componentType = 5122 }), { code: 'GLB_ATTRIBUTE_TYPE' })
  await assert.rejects(inspect(g => {
    g.extensionsUsed = ['KHR_mesh_quantization']
    g.accessors[0].componentType = 5125
  }), { code: 'GLB_ATTRIBUTE_TYPE' })
  await assert.rejects(inspect(g => {
    g.accessors[0].byteOffset = 1
    g.bufferViews[0].byteLength = 40
  }), { code: 'GLB_ACCESSOR' })
})

test('index validation uses unsigned values, accessor offsets and per-primitive vertex counts', async () => {
  await assert.rejects(inspect((g,bin) => { bin[74] = 3 }), { code: 'GLB_INDEX_RANGE' })
  await assert.rejects(inspect(g => { g.accessors[2].normalized = true }), { code: 'GLB_ATTRIBUTE_TYPE' })
  const shared = last => inspect((g,bin) => {
    g.bufferViews[0].byteLength = 48
    g.accessors[0].count = 4
    g.accessors[1].bufferView = 0
    g.bufferViews[2] = {buffer:0, byteOffset:48, byteLength:16}
    Object.assign(g.accessors[2], {componentType:5125, byteOffset:4})
    bin.writeUInt32LE(0x80000000,48)
    bin.writeUInt32LE(0,52)
    bin.writeUInt32LE(1,56)
    bin.writeUInt32LE(last,60)
  })
  await shared(2)
  await assert.rejects(shared(3), { code: 'GLB_INDEX_RANGE' })
  await assert.rejects(shared(0x80000000), { code: 'GLB_INDEX_RANGE' })
})

test('quantized triangle strips and fans allow four elements but never fewer than three', async () => {
  const primitive = (mode, count, indexed) => inspect((g,bin) => {
    g.extensionsRequired = g.extensionsUsed = ['KHR_mesh_quantization']
    Object.assign(g.accessors[0], {componentType:5122, normalized:true, count:indexed ? 4 : count})
    g.bufferViews[0].byteStride = 8
    const p = g.meshes[0].primitives[0]
    p.mode = mode
    if (indexed) {
      g.bufferViews[2].byteLength = 4
      bin[75] = 3
      g.accessors[2].count = count
      delete g.meshes[1].primitives[0].indices
    } else delete p.indices
  })
  for (const indexed of [true,false]) {
    await assert.rejects(primitive(4,4,indexed), { code: 'GLB_INCOMPLETE_TRIANGLES' })
    for (const mode of [5,6]) {
      await primitive(mode,4,indexed)
      await assert.rejects(primitive(mode,2,indexed), { code: 'GLB_INCOMPLETE_TRIANGLES' })
    }
  }
})

test('a local edit is allowed only for the designated instance', async () => {
  const before = await inspect()
  const after = await inspect((g,bin)=>bin.writeFloatLE(.8,12))
  const diff = await compareModels(before,after,['A'])
  assert.deepEqual(diff,{ok:true,changed:[{id:'A',fields:['geometry']}],unexpected:[],uncertain:[]})
  assert.deepEqual((await compareModels(before,after)).unexpected,['A'])
  assert.deepEqual((await compareModels(before,before,['wrong'])).uncertain,['wrong'])
})

test('shared indices and shared material changes reach other instances', async () => {
  const before = await inspect()
  const after = await inspect((g,bin)=>{
    bin.set([0,2,1],72)
    g.materials[0].pbrMetallicRoughness.baseColorFactor[1]=0.3
  })
  const diff = await compareModels(before,after,['A'])
  assert(!diff.ok)
  assert.deepEqual(diff.changed.map(c=>c.fields),[['geometry','material'],['geometry','material']])
  assert.deepEqual(diff.unexpected,['B'])
})

test('texture data is compared at its resolved buffer view', async () => {
  // Encoded bytes are opaque to the diff; no image decoding is needed.
  const textured = b => inspect((g,bin)=>{
    g.bufferViews.push({buffer:0,byteOffset:75,byteLength:1})
    g.images=[{bufferView:3,mimeType:'image/png'}]
    g.textures=[{source:0}]
    g.materials[0].pbrMetallicRoughness.baseColorTexture={index:0}
    bin[75]=b
  })
  const diff = await compareModels(await textured(0),await textured(1),['B'])
  assert.deepEqual(diff.unexpected,['A'])
  assert.deepEqual(diff.changed[0].fields,['material'])
})

test('parent transforms, hierarchy changes and scene membership are checked', async () => {
  const before = await inspect()
  const moved = await inspect(g=>g.nodes[0].translation=[2,0,0])
  const diff = await compareModels(before,moved,['A'])
  assert.deepEqual(diff.unexpected,['B'])
  assert.deepEqual(diff.changed[0].fields,['transform'])
  const renamed = await inspect(g=>g.nodes[0].name='group2')
  assert.deepEqual((await compareModels(before,renamed)).changed[0].fields,['hierarchy'])
  const reduced = await inspect(g=>g.nodes[0].children.pop())
  assert.deepEqual((await compareModels(before,reduced)).changed,[{id:'B',fields:['removed']}])
  assert.deepEqual((await compareModels(reduced,before)).changed,[{id:'B',fields:['added']}])
})

test('node reindexing alone is harmless for unique names; ambiguous nodes fail closed', async () => {
  const reordered = await inspect(g=>g.nodes.splice(1,2,g.nodes[2],g.nodes[1]))
  assert.deepEqual((await compareModels(await inspect(),reordered)).changed,[])
  const a = await inspect(g=>delete g.nodes[2].name)
  const b = await inspect((g,bin)=>{delete g.nodes[2].name; bin.writeFloatLE(.5,12)})
  const result = await compareModels(a,b,['A'])
  assert(!result.ok)
  assert.deepEqual(result.uncertain,['node:2'])
})

test('a numerical alias cannot silently follow a different node', async () => {
  const pack = {parts:[{id:'left',node:1},{id:'right',node:2}]}
  const before = await inspectModel(fixture(),pack)
  const after = await inspectModel(fixture(g=>g.nodes.splice(1,2,g.nodes[2],g.nodes[1])),pack)
  const diff = await compareModels(before,after,['left','right'])
  assert(!diff.ok)
  assert.deepEqual(diff.uncertain,['left','right'])
  await assert.rejects(compareModels(before,after,'left'), { code: 'INVALID_SCOPE' })
})

test('anonymous bindings survive pin removal and label changes only on identical GLB bytes', async () => {
  const data = fixture(g=>delete g.nodes[2].name)
  const parts = ['A',{id:'ring',node:2}]
  const before = await inspectModel(data,{parts,modelSha256:await hash(data)})
  for (const rows of [parts,[{id:'ring',node:2,label:'外圈'},'A']]) {
    const after = await inspectModel(data,{parts:rows})
    assert.deepEqual(await compareModels(before,after),{ok:true,changed:[],unexpected:[],uncertain:[]})
  }
  const edited = fixture((g,bin)=>{delete g.nodes[2].name; bin.writeFloatLE(.5,12)})
  for (const modelSha256 of [undefined,await hash(edited)]) {
    const after = await inspectModel(edited,{parts,modelSha256})
    const diff = await compareModels(before,after,['A','ring'])
    assert.equal(diff.ok,false)
    assert.deepEqual(diff.uncertain,['ring'])
    assert.deepEqual((await compareModels(before,after)).unexpected,['A'])
  }
})

test('same-file anonymous rebindings require review even when the owned mesh is unchanged', async () => {
  const data = fixture(g=>{
    g.nodes[0].children = [3,2]
    delete g.nodes[1].name
    delete g.nodes[2].name
    g.nodes.push({children:[1]})
  })
  const modelSha256 = await hash(data)
  const bind = (left,right,pin) => inspectModel(data,{
    parts:[{id:'left',node:left},{id:'right',node:right}],modelSha256:pin
  })
  const before = await bind(3,2,modelSha256)
  const newRoot = await compareModels(before,await bind(1,2),['left'])
  assert.deepEqual(newRoot,{ok:false,changed:[],unexpected:[],uncertain:['left']})
  const swapped = await compareModels(before,await bind(2,3,modelSha256),['left','right'])
  assert.equal(swapped.ok,false)
  assert.deepEqual(swapped.uncertain,['left','right'])
})
