import { failure } from './errors.mjs'
// The Pocket generator gives each piece its own primitive and material.
export function recolorPocket(bytes, includeRing = false) {
  const output = new Uint8Array(bytes instanceof Uint8Array ? bytes : bytes.slice(0))
  const size = new DataView(output.buffer).getUint32(12, true)
  const json = output.subarray(20, 20 + size)
  const gltf = JSON.parse(new TextDecoder().decode(json))
  function tint(name, color) {
    const node = gltf.nodes.find(n => n.name === name)
    const primitive = gltf.meshes[node?.mesh]?.primitives[0]
    const pbr = gltf.materials[primitive?.material]?.pbrMetallicRoughness
    if (!pbr) throw failure('DEMO_ONLY')
    pbr.baseColorFactor = color
  }
  tint('Glass@1', [0.04, 0.24, 0.94, 1])
  if (includeRing) tint('Ring@1', [0.95, 0.14, 0.03, 1])

  // The new colors use shorter decimals. Keep the original BIN chunk in place.
  const updated = new TextEncoder().encode(JSON.stringify(gltf))
  if (updated.length > size) throw failure('DEMO_MATERIAL')
  json.fill(0x20)
  json.set(updated)
  return output.buffer
}

// A slightly domed lens and a localized bulge in the upper right of the
// outer ring. This fixture targets the original Pocket cylinder accessors.
export function reshapePocket(input, bulge = true) {
  const bytes = new Uint8Array(input instanceof Uint8Array ? input : input.slice(0))
  const view = new DataView(bytes.buffer)
  const end = 20 + view.getUint32(12, true)
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)))
  function shape(name, move) {
    const node = gltf.nodes.find(n => n.name === name)
    const primitive = gltf.meshes[node.mesh].primitives[0]
    const pos = gltf.accessors[primitive.attributes.POSITION]
    const buf = gltf.bufferViews[pos.bufferView]
    if (pos.componentType !== 5126 || pos.type !== 'VEC3') throw failure('DEMO_POSITION')
    let offset = end + 8 + (buf.byteOffset ?? 0) + (pos.byteOffset ?? 0)
    let min = Infinity, max = -Infinity
    for (let i = 0; i < pos.count; i++, offset += buf.byteStride ?? 12) {
      const x = view.getFloat32(offset, true), y = view.getFloat32(offset + 4, true)
      const z = view.getFloat32(offset + 8, true)
      if (z > 0) view.setFloat32(offset + 8, z + move(x, y), true)
      const updated = view.getFloat32(offset + 8, true)
      min = Math.min(min, updated)
      max = Math.max(max, updated)
    }
    pos.min[2] = min
    pos.max[2] = max
  }
  shape('Glass@1', (x, y) => Math.hypot(x, y) < .01 ? .052 : 0)
  if (bulge) shape('Ring@1', (x, y) => .065 * Math.exp(-18 * ((x - .43) ** 2 + (y - .41) ** 2)))
  const json = new TextEncoder().encode(JSON.stringify(gltf))
  const length = Math.ceil(json.length / 4) * 4
  const out = new Uint8Array(20 + length + bytes.length - end)
  out.set(bytes.subarray(0, 20))
  out.fill(32, 20, 20 + length)
  out.set(json, 20)
  out.set(bytes.subarray(end), 20 + length)
  const header = new DataView(out.buffer)
  header.setUint32(8, out.length, true)
  header.setUint32(12, length, true)
  return out.buffer
}
