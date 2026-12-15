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
    if (!pbr) throw Error('试色仅适用于内置相机')
    pbr.baseColorFactor = color
  }
  tint('Glass@1', [0.04, 0.24, 0.94, 1])
  if (includeRing) tint('Ring@1', [0.95, 0.14, 0.03, 1])

  // The new colors use shorter decimals. Keep the original BIN chunk in place.
  const updated = new TextEncoder().encode(JSON.stringify(gltf))
  if (updated.length > size) throw Error('内置相机的材质格式已变化')
  json.fill(0x20)
  json.set(updated)
  return output.buffer
}
