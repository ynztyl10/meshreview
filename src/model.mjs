// No renderer or server state here. Indices always refer to the source glTF nodes.
import { failure } from './errors.mjs'
import { fingerprintParts, hash, canonical } from './diff.mjs'

const invalid = (code,...args) => { throw failure(code,...args) }
const isIndex = i => Number.isSafeInteger(i) && i >= 0
// eslint-disable-next-line no-control-regex -- reject ASCII control characters in part IDs
const clean = s => typeof s === 'string' && s.trim() && !/[\x00-\x1f\x7f]/.test(s)
const object = item => item && typeof item === 'object' && !Array.isArray(item)

function readContainer(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = offset => view.getUint32(offset, true)
  if (bytes.length < 28 || word(0) !== 0x46546c67 || word(4) !== 2 ||
      word(8) !== bytes.length || word(16) !== 0x4e4f534a) invalid('GLB_HEADER')
  const next = 20 + word(12)
  if (next % 4 || next + 8 > bytes.length || word(next + 4) !== 0x004e4942 ||
      word(next) % 4 || next + 8 + word(next) !== bytes.length) invalid('GLB_BIN')
  let gltf
  try {
    gltf = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, next)))
  } catch { invalid('GLB_JSON') }
  const bin = bytes.subarray(next + 8)
  if (gltf?.asset?.version !== '2.0' || !Array.isArray(gltf.buffers) || gltf.buffers.length !== 1 ||
      !object(gltf.buffers[0]) || 'uri' in gltf.buffers[0]) invalid('GLB_EXTERNAL_BUFFER')
  const size = gltf.buffers[0].byteLength
  if (!isIndex(size) || bin.length < size || bin.length - size > 3) invalid('GLB_BUFFER_LENGTH')
  return { gltf, bin: bin.subarray(0, size) }
}

const supported = new Set([
  'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_unlit',
  'KHR_materials_clearcoat', 'KHR_materials_sheen', 'KHR_materials_specular',
  'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior',
  'KHR_materials_emissive_strength', 'KHR_materials_iridescence',
  'KHR_materials_anisotropy', 'KHR_materials_dispersion'
])

function checkStatic(g) {
  for (const key of ['scenes','nodes','meshes','bufferViews','accessors','materials','textures','samplers','images']) {
    if (g[key] !== undefined && (!Array.isArray(g[key]) || !g[key].every(object))) invalid('GLB_ARRAY', key)
  }
  if (g.scenes?.length !== 1 || (g.scene !== undefined && g.scene !== 0)) invalid('GLB_SCENES')
  if (g.animations?.length || g.skins?.length || g.nodes?.some(n => n.skin != null || n.weights) ||
      g.meshes?.some(m => m.weights || !Array.isArray(m.primitives) || m.primitives.some(p => !object(p) || p.targets))) {
    invalid('GLB_DYNAMIC')
  }
  const used = new Set()
  for (const names of [g.extensionsUsed, g.extensionsRequired]) {
    if (names === undefined) continue
    if (!Array.isArray(names) || !names.every(clean)) invalid('GLB_EXTENSION_LIST')
    for (const name of names) used.add(name)
  }
  // Some exporters omit extensionsUsed. Check the objects as well before loading the GLB.
  for (const obj of [g,...(g.nodes ?? []),...(g.bufferViews ?? []),...(g.meshes ?? []),
    ...(g.meshes ?? []).flatMap(m => m.primitives),...(g.textures ?? []),...(g.materials ?? [])]) {
    for (const name of Object.keys(obj.extensions ?? {})) used.add(name)
  }
  for (const ext of used) if (!supported.has(ext)) invalid('GLB_EXTENSION', ext)
  for (const image of g.images ?? []) {
    if ('uri' in image || !isIndex(image.bufferView) || !['image/jpeg','image/png'].includes(image.mimeType)) {
      invalid('GLB_IMAGE')
    }
  }
}

function activeTree(g) {
  const order = [], names = new Map(), parent = new Map()
  function visit(i, p) {
    if (!isIndex(i) || !g.nodes?.[i] || parent.has(i)) invalid('GLB_NODE_GRAPH')
    const n = g.nodes[i]
    if (n.mesh !== undefined && (!isIndex(n.mesh) || !g.meshes?.[n.mesh])) invalid('GLB_MESH_REFERENCE')
    for (const [key, len] of [['matrix',16],['scale',3],['rotation',4],['translation',3]]) {
      if (n[key] !== undefined && (!Array.isArray(n[key]) || n[key].length !== len || !n[key].every(Number.isFinite))) {
        invalid('GLB_TRANSFORM')
      }
    }
    if (n.matrix && (n.rotation || n.scale || n.translation)) invalid('GLB_TRANSFORM_CONFLICT')
    if (clean(n.name)) {
      if (!names.has(n.name)) names.set(n.name, [])
      names.get(n.name).push(i)
    }
    if (n.children !== undefined && !Array.isArray(n.children)) invalid('GLB_CHILDREN')
    parent.set(i, p)
    order.push(i)
  }
  for (const root of g.scenes[0].nodes ?? []) visit(root, null)
  for (const i of order) for (const child of g.nodes[i].children ?? []) visit(child, i)
  if (!order.some(i => g.nodes[i].mesh !== undefined)) invalid('GLB_EMPTY_SCENE')
  return { order, names, parent }
}

function bindParts(g, tree, manifest, modelSha256) {
  const { order, names, parent } = tree
  if (!manifest) {
    return order.filter(i => g.nodes[i].mesh !== undefined).map(i => {
      const name = g.nodes[i].name
      const stable = names.get(name)?.length === 1
      let id = stable ? name : 'node:' + i
      if (!stable) while (names.has(id)) id = '_' + id
      return { id, label: stable ? name : (clean(name) ? name : '节点') + ' · ' + i, nodes: [i], stable, anonymous: !clean(name) }
    })
  }
  if (manifest.modelSha256 !== undefined && manifest.modelSha256 !== modelSha256) invalid('MANIFEST_DIGEST')
  if (('steps' in manifest) === ('parts' in manifest)) invalid('MANIFEST_FORMAT')
  const rows = Array.isArray(manifest.steps) ? manifest.steps.flatMap(step => {
    if (!Array.isArray(step?.parts)) invalid('MANIFEST_STEP')
    return step.parts
  }) : manifest.parts
  if (!Array.isArray(rows) || !rows.length || (manifest.instancesOnKit ?? 1) !== 1 ||
      (manifest.totalParts !== undefined && manifest.totalParts !== rows.length)) invalid('MANIFEST_COUNT')
  const ids = new Set(), roots = new Map(), owners = new Map()
  const parts = rows.map(item => {
    const row = typeof item === 'string' ? {id:item} : item
    if (!clean(row?.id) || ids.has(row.id)) invalid('MANIFEST_ID')
    ids.add(row.id)
    const matches = names.get(row.id)
    if (row.node === undefined && matches?.length !== 1) invalid('MANIFEST_AMBIGUOUS', row.id)
    const i = row.node === undefined ? matches[0] : row.node
    if (!parent.has(i) || roots.has(i)) invalid('MANIFEST_NODE', row.id)
    const rootName = g.nodes[i].name ?? null
    const uniqueRoot = names.get(rootName)?.length === 1
    const stable = !!manifest.modelSha256 || uniqueRoot
    const part = { id: row.id, label: clean(row.label) ? row.label : row.id, nodes: [],
      stable, rootName, rootNode: i, uniqueRoot }
    roots.set(i, part)
    return part
  })
  for (const i of order) {
    const outer = owners.get(parent.get(i))
    if (outer && roots.has(i)) invalid('MANIFEST_NESTED', roots.get(i).id)
    const part = roots.get(i) ?? outer
    owners.set(i, part)
    if (g.nodes[i].mesh !== undefined) {
      if (!part) invalid('MANIFEST_MISSING', i)
      part.nodes.push(i)
    }
  }
  for (const part of parts) if (!part.nodes.length) invalid('MANIFEST_EMPTY', part.id)
  return parts
}

export function parseManifest(text) {
  let manifest
  try {
    manifest = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw failure('MANIFEST_JSON')
  }
  if (!object(manifest)) throw failure('INVALID_MANIFEST')
  return manifest
}

export async function inspectModel(input, manifest = null) {
  if (manifest !== null && !object(manifest)) invalid('INVALID_MANIFEST')
  if (!ArrayBuffer.isView(input) && !(input instanceof ArrayBuffer)) invalid('GLB_INPUT')
  const bytes = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input)
  const { gltf, bin } = readContainer(bytes)
  checkStatic(gltf)
  const tree = activeTree(gltf)
  const modelSha256 = await hash(bytes)
  const parts = bindParts(gltf, tree, manifest, modelSha256)
  const manifestSha256 = manifest ? await hash(canonical(manifest)) : null
  await fingerprintParts(gltf, bin, tree, parts)
  return { modelSha256, manifestSha256, parts, explicit: !!manifest }
}
