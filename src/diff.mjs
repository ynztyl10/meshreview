// Fingerprint resources by content, not their glTF array indices or BIN offsets.
const encoder = new TextEncoder()
export async function hash(value) {
  const bytes = typeof value === 'string' ? encoder.encode(value) : value
  const data = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('')
}
export const canonical = obj => JSON.stringify(obj, (_, value) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value)

const natural = i => Number.isSafeInteger(i) && i >= 0
function ref(list, index, kind) {
  if (!natural(index) || !list?.[index]) throw new Error('GLB 引用不存在 · ' + kind)
  return list[index]
}
const sizes = {5120:1, 5121:1, 5122:2, 5123:2, 5125:4, 5126:4}
const widths = {SCALAR:1, VEC2:2, VEC3:3, VEC4:4}

async function resources(g, bin) {
  const views = (g.bufferViews ?? []).map(v => {
    const offset = v.byteOffset ?? 0
    if (v.buffer !== 0 || !natural(offset) || !natural(v.byteLength) || !v.byteLength ||
      offset + v.byteLength > bin.byteLength) throw new Error('GLB 缓冲区越界')
    return bin.subarray(offset, offset + v.byteLength)
  })
  const attrs = []
  for (const a of g.accessors ?? []) {
    if (a.sparse) throw new Error('请展开稀疏访问器后再载入')
    const src = ref(views,a.bufferView,'bufferView')
    const {type, componentType, count} = a
    const size = sizes[componentType] * widths[type], start = a.byteOffset ?? 0
    const stride = g.bufferViews[a.bufferView].byteStride ?? size
    if (!natural(componentType) || !natural(size) || !natural(count) || !count || !natural(start) ||
      !natural(stride) || stride < size || start + (count-1)*stride + size > src.length) {
      throw new Error('GLB 访问器越界或类型无效')
    }
    // Ignore unrelated attributes in interleaved buffers.
    let data = src.subarray(start, start + count*size)
    if (stride !== size) {
      data = new Uint8Array(count*size)
      for (let i=0, offset=start; i<count; i++,offset+=stride) data.set(src.subarray(offset,offset+size), i*size)
    }
    attrs.push({ type, componentType, count, normalized:!!a.normalized, sha:await hash(data) })
  }
  const images = []
  for (const img of g.images ?? []) {
    images.push({mime:img.mimeType, sha:await hash(ref(views,img.bufferView,'image'))})
  }
  const textures = (g.textures ?? []).map(t => ({
    image: ref(images,t.source,'texture'),
    sampler: t.sampler === undefined ? {} : ref(g.samplers,t.sampler,'sampler')
  }))
  const materials = []
  for (const m of g.materials ?? []) {
    const resolved = JSON.stringify(m, (k,v) => k.endsWith('Texture') && v?.index !== undefined
      ? {...v, index:ref(textures,v.index,'material texture')} : v)
    materials.push(await hash(canonical(JSON.parse(resolved))))
  }
  return {attrs,materials}
}

const fields = ['geometry','material','transform','hierarchy']
export async function fingerprintParts(g, bin, tree, parts) {
  const {attrs,materials} = await resources(g, bin)
  const meshes = (g.meshes ?? []).map(mesh => {
    if (!mesh.primitives.length) throw new Error('GLB 网格没有图元')
    const geometry=[], material=[]
    for (const p of mesh.primitives) {
      const mode = p.mode ?? 4
      if (![4,5,6].includes(mode)) throw new Error('仅支持三角形网格')
      const pos = ref(attrs,p.attributes?.POSITION,'POSITION')
      const indices = p.indices === undefined ? null : ref(attrs,p.indices,'indices')
      if (pos.type !== 'VEC3' || (indices && (indices.type !== 'SCALAR' ||
        ![5121,5123,5125].includes(indices.componentType)))) throw new Error('顶点或索引类型无效')
      const streams = Object.entries(p.attributes).map(([k,i])=>{
        const accessor=ref(attrs,i,k)
        if (accessor.count!==pos.count) throw new Error('顶点属性数量不一致')
        return [k,accessor]
      })
      geometry.push({mode,indices,attributes:Object.fromEntries(streams)})
      material.push(p.material === undefined ? null : ref(materials,p.material,'material'))
    }
    return {geometry,material}
  })
  for (const part of parts) {
    const elements = part.nodes.map(i => {
      const path = [], transform = []
      for (let j=i; j!==null; j=tree.parent.get(j)) {
        const {name,matrix,translation,rotation,scale}=g.nodes[j]
        path.push(tree.names.get(name)?.length===1 ? name : [name,j])
        transform.push(matrix ?? [translation ?? [0,0,0],rotation ?? [0,0,0,1],scale ?? [1,1,1]])
      }
      return {...meshes[g.nodes[i].mesh],hierarchy:canonical(path),transform}
    })
    elements.sort((a,b)=>a.hierarchy < b.hierarchy ? -1 : a.hierarchy > b.hierarchy ? 1 : 0)
    part.signatures = Object.fromEntries(await Promise.all(fields.map(async k =>
      [k,await hash(canonical(elements.map(item=>item[k])))])))
  }
}

// Within one GLB, compare actual bindings so labels and digest pins can differ.
function sameBinding(a, b) {
  return a && b && a.rootNode === b.rootNode && a.nodes.length === b.nodes.length &&
    a.nodes.every((node,i) => node === b.nodes[i])
}

// A digest pin resolves an index only for that file. Across files require a unique name.
const ambiguous = part => part && !(part.uniqueRoot ?? part.stable)

export async function compareModels(before, after, allowedIds = []) {
  if (!Array.isArray(allowedIds) || !allowedIds.every(id => typeof id === 'string' && id.trim())) {
    throw new Error('允许修改的零件必须以 ID 数组提供')
  }
  const old = new Map(before.parts.map(p=>[p.id,p]))
  const next = new Map(after.parts.map(p=>[p.id,p]))
  const allowed = new Set(allowedIds)
  const uncertain = new Set([...allowed].filter(id=>!old.has(id)))
  const changed=[], unexpected=[]
  const sameModel = !!before.modelSha256 && before.modelSha256 === after.modelSha256
  for (const id of new Set([...old.keys(),...next.keys()])) {
    const a=old.get(id), b=next.get(id)
    // A reused numeric manifest may now point at another named object.
    const rebound = a && b && a.rootName !== b.rootName
    const unverified = sameModel ? !sameBinding(a,b) : ambiguous(a) || ambiguous(b)
    if (before.explicit!==after.explicit || rebound || unverified) uncertain.add(id)
    const diff = !a ? ['added'] : !b ? ['removed'] : fields.filter(k=>{
      if (!a.signatures?.[k] || !b.signatures?.[k]) uncertain.add(id)
      return a.signatures?.[k] !== b.signatures?.[k]
    })
    if (diff.length) {
      changed.push({id, fields:diff})
      if (!allowed.has(id)) unexpected.push(id)
    }
  }
  return {ok:!unexpected.length && !uncertain.size,changed,unexpected,uncertain:[...uncertain]}
}
