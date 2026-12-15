import { failure } from './errors.mjs'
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
  if (!natural(index) || !list?.[index]) throw failure('GLB_REFERENCE', kind)
  return list[index]
}
const sizes = {5120:1, 5121:1, 5122:2, 5123:2, 5125:4, 5126:4}
const widths = {SCALAR:1, VEC2:2, VEC3:3, VEC4:4}
const indexTypes = [5121,5123,5125]
const readers = {5120:'getInt8',5121:'getUint8',5122:'getInt16',5123:'getUint16',5125:'getUint32',5126:'getFloat32'}

// GLTFLoader uses POSITION bounds for culling and framing. If both are absent
// it can compute them from geometry. Never pass partial or stale bounds through.
function checkBounds(data, {min, max, componentType}) {
  if (min === undefined && max === undefined) return
  const valid = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  if (!valid(min) || !valid(max)) throw failure('GLB_BOUNDS_INVALID')
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = sizes[componentType], read = readers[componentType]
  // Bounds are stored before normalization, including for quantized vertices.
  for (let axis=0; axis<3; axis++) {
    let low = Infinity, high = -Infinity
    for (let i=axis*size; i<data.length; i+=3*size) {
      const value = view[read](i,true)
      low = Math.min(low,value)
      high = Math.max(high,value)
    }
    const lower = componentType === 5126 ? Math.fround(min[axis]) : min[axis]
    const upper = componentType === 5126 ? Math.fround(max[axis]) : max[axis]
    if (low !== lower || high !== upper) throw failure('GLB_BOUNDS_MISMATCH')
  }
}

// Keep the original index stream in the fingerprint (including winding and
// repeated corners). Gather each referenced attribute row once, in first-use
// order. Unused rows may belong to an entirely different part.
function usedVertices(data, componentType, count) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = sizes[componentType], read = readers[componentType]
  const seen = new Uint8Array(count)
  const rows = new Uint32Array(Math.min(count, data.length/size))
  let n = 0
  for (let i=0; i<data.length; i+=size) {
    const index = view[read](i,true)
    if (!seen[index]) {
      seen[index] = 1
      rows[n++] = index
    }
  }
  return rows.subarray(0,n)
}

async function fingerprint(accessor, rows) {
  const {data,type,componentType,normalized,count} = accessor
  let bytes = data
  if (rows) {
    const size = data.length/count
    bytes = new Uint8Array(rows.length*size)
    for (let i=0; i<rows.length; i++) {
      const start = rows[i]*size
      bytes.set(data.subarray(start,start+size),i*size)
    }
  }
  return {type,componentType,normalized,count:rows?.length ?? count,sha:await hash(bytes)}
}

// Scan the packed bytes once per accessor, even when many primitives share it.
// Accessor min/max metadata cannot establish that the underlying data is valid.
function inspectValues(data, {componentType, type}) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (componentType === 5126) {
    for (let i=0; i<data.length; i+=4) {
      if (!Number.isFinite(view.getFloat32(i,true))) throw failure('GLB_NONFINITE')
    }
  } else if (type === 'SCALAR' && indexTypes.includes(componentType)) {
    const size = sizes[componentType]
    let max = 0
    for (let i=0; i<data.length; i+=size) {
      const value = size === 1 ? data[i] : size === 2 ? view.getUint16(i,true) : view.getUint32(i,true)
      if (value > max) max = value
    }
    return max
  }
}

async function resources(g, bin) {
  const views = (g.bufferViews ?? []).map(v => {
    const offset = v.byteOffset ?? 0
    if (v.buffer !== 0 || !natural(offset) || !natural(v.byteLength) || !v.byteLength ||
      offset + v.byteLength > bin.byteLength) throw failure('GLB_BUFFER_RANGE')
    return bin.subarray(offset, offset + v.byteLength)
  })
  const attrs = [], indexMaxima = []
  for (const a of g.accessors ?? []) {
    if (a.sparse) throw failure('GLB_SPARSE')
    const src = ref(views,a.bufferView,'bufferView')
    const {type, componentType, count} = a
    const componentSize = sizes[componentType]
    const size = componentSize * widths[type], start = a.byteOffset ?? 0
    const {byteOffset = 0, byteStride} = g.bufferViews[a.bufferView]
    const stride = byteStride ?? size
    if (!natural(componentType) || !natural(size) || !natural(count) || !count || !natural(start) ||
      start % componentSize || byteOffset % componentSize || (byteStride !== undefined && (stride % 4 || stride > 252)) ||
      !natural(stride) || stride < size || start + (count-1)*stride + size > src.length) {
      throw failure('GLB_ACCESSOR')
    }
    // Ignore unrelated attributes in interleaved buffers.
    let data = src.subarray(start, start + count*size)
    if (stride !== size) {
      // GLTFLoader reads whole rows starting at the stride containing byteOffset.
      // Reject a clipped final row or an attribute that crosses the row boundary.
      const withinRow = start % stride
      if (withinRow + size > stride || start - withinRow + count * stride > src.length) {
        throw failure('GLB_STRIDE')
      }
      data = new Uint8Array(count*size)
      for (let i=0, offset=start; i<count; i++,offset+=stride) data.set(src.subarray(offset,offset+size), i*size)
    }
    indexMaxima.push(inspectValues(data, a))
    attrs.push({ type, componentType, count, normalized:!!a.normalized, data })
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
  return {attrs,materials,indexMaxima}
}

const fields = ['geometry','material','transform','hierarchy']
export async function fingerprintParts(g, bin, tree, parts) {
  const {attrs,materials,indexMaxima} = await resources(g, bin)
  const quantized = g.extensionsUsed?.includes('KHR_mesh_quantization') ||
    g.extensionsRequired?.includes('KHR_mesh_quantization')
  const checked = new Set(), signatures = new Map(), meshes = []
  for (const mesh of g.meshes ?? []) {
    if (!mesh.primitives.length) throw failure('GLB_EMPTY_MESH')
    const geometry=[], material=[]
    for (const p of mesh.primitives) {
      const mode = p.mode ?? 4
      if (![4,5,6].includes(mode)) throw failure('GLB_PRIMITIVE_ONLY')
      const pos = ref(attrs,p.attributes?.POSITION,'POSITION')
      const indices = p.indices === undefined ? null : ref(attrs,p.indices,'indices')
      const validPosition = pos.componentType === 5126 ? !pos.normalized :
        quantized && [5120,5121,5122,5123].includes(pos.componentType)
      if (pos.type !== 'VEC3' || !validPosition || (indices && (indices.type !== 'SCALAR' ||
        indices.normalized || !indexTypes.includes(indices.componentType)))) throw failure('GLB_ATTRIBUTE_TYPE')
      const count = indices?.count ?? pos.count
      if (count < 3 || (mode === 4 && count % 3)) throw failure('GLB_INCOMPLETE_TRIANGLES')
      if (indices) {
        // WebGL 2 reserves the largest representable value for primitive restart.
        const restart = 2 ** (8 * sizes[indices.componentType]) - 1
        const max = indexMaxima[p.indices]
        if (max === undefined || max >= pos.count || max === restart) throw failure('GLB_INDEX_RANGE')
      }
      const position = p.attributes.POSITION
      if (!checked.has(position)) {
        checkBounds(pos.data,g.accessors[position])
        checked.add(position)
      }
      // Cache only digests. A shared stream may have different subsets per
      // primitive, and the packed vertex buffers should not escape inspection.
      let rows
      const streams = []
      for (const [k,i] of Object.entries(p.attributes)) {
        const accessor=ref(attrs,i,k)
        if (accessor.count!==pos.count) throw failure('GLB_ATTRIBUTE_COUNT')
        const key = i + ':' + p.indices
        if (!signatures.has(key)) {
          if (indices) rows ??= usedVertices(indices.data,indices.componentType,pos.count)
          signatures.set(key,await fingerprint(accessor,rows))
        }
        streams.push([k,signatures.get(key)])
      }
      if (indices && !signatures.has(p.indices)) signatures.set(p.indices,await fingerprint(indices))
      geometry.push({mode,indices:signatures.get(p.indices) ?? null,attributes:Object.fromEntries(streams)})
      material.push(p.material === undefined ? null : ref(materials,p.material,'material'))
    }
    meshes.push({geometry,material})
  }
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
    throw failure('INVALID_SCOPE')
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
