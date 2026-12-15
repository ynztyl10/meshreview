// Only this boundary needs Three.js objects. Transfer fresh arrays to the worker,
// never the loader's shared buffers. mesh.matrix excludes all inspection offsets.
export function packSurface(meshes) {
  return meshes.map(mesh => {
    const { id } = mesh.userData
    const { attributes: { position }, index } = mesh.geometry
    const count = index?.count ?? position.count
    if (!count || count % 3) throw new Error('三角网格不完整 · ' + id)
    const positions = new Float64Array(position.count * 3)
    const point = mesh.position.clone()
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrix).toArray(positions, i * 3)
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
        throw new Error('顶点坐标无效 · ' + id)
      }
    }
    const indices = index ? new Uint32Array(count) : null
    if (index) for (let i = 0; i < count; i++) {
      const vertex = index.getX(i)
      if (!Number.isInteger(vertex) || vertex < 0 || vertex >= position.count) throw new Error('三角面索引越界 · ' + id)
      indices[i] = vertex
    }
    return { id, positions, indices }
  })
}

function segmentSquared(dx, dy, dz, ex, ey, ez) {
  const lengthSq = ex * ex + ey * ey + ez * ez
  const t = lengthSq ? Math.max(0, Math.min(1, (dx * ex + dy * ey + dz * ez) / lengthSq)) : 0
  return (dx - t * ex) ** 2 + (dy - t * ey) ** 2 + (dz - t * ez) ** 2
}

// Orthogonal projection onto the plane is valid inside the triangle. Outside,
// and for a collapsed face, the closest point is on one of its three edges.
function triangleSquared(p, a, b, c, x, y, z) {
  const dx = x - p[a], dy = y - p[a + 1], dz = z - p[a + 2]
  const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2]
  const fx = p[c] - p[a], fy = p[c + 1] - p[a + 1], fz = p[c + 2] - p[a + 2]
  if ((x === p[a] && y === p[a + 1] && z === p[a + 2]) ||
      (x === p[b] && y === p[b + 1] && z === p[b + 2]) ||
      (x === p[c] && y === p[c + 1] && z === p[c + 2])) return 0
  const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx
  const n2 = nx * nx + ny * ny + nz * nz
  const u = (dy * fz - dz * fy) * nx + (dz * fx - dx * fz) * ny + (dx * fy - dy * fx) * nz
  const v = (ey * dz - ez * dy) * nx + (ez * dx - ex * dz) * ny + (ex * dy - ey * dx) * nz
  const squared = n2 > 0 && u >= 0 && v >= 0 && u + v <= n2
    ? (dx * nx + dy * ny + dz * nz) ** 2 / n2
    : Math.min(
      segmentSquared(dx, dy, dz, ex, ey, ez),
      segmentSquared(dx, dy, dz, fx, fy, fz),
      segmentSquared(x - p[b], y - p[b + 1], z - p[b + 2], fx - ex, fy - ey, fz - ez)
    )
  // Keep coplanar retessellation roundoff out of the colour scale. Use local
  // edges, never the scene span or distance to the world origin.
  const scale2 = ex * ex + ey * ey + ez * ez + fx * fx + fy * fy + fz * fz
  return squared <= (4 * Number.EPSILON) ** 2 * scale2 ? 0 : squared
}

function boxSquared({ lo, hi }, x, y, z) {
  return Math.max(lo[0] - x, 0, x - hi[0]) ** 2 +
    Math.max(lo[1] - y, 0, y - hi[1]) ** 2 + Math.max(lo[2] - z, 0, z - hi[2]) ** 2
}

// One BVH covers every primitive belonging to this part. The face array stores
// coordinate offsets and is partitioned in place, leaving the source order intact.
function buildSurface(meshes) {
  const p = meshes.length === 1 ? meshes[0].positions
    : new Float64Array(meshes.reduce((sum, m) => sum + m.positions.length, 0))
  const faces = new Uint32Array(meshes.reduce((sum, m) => sum + (m.indices?.length ?? m.positions.length / 3), 0))
  let base = 0, next = 0
  for (const { positions, indices } of meshes) {
    if (positions !== p) p.set(positions, base)
    const count = indices?.length ?? positions.length / 3
    for (let i = 0; i < count; i++) faces[next++] = base + 3 * (indices ? indices[i] : i)
    base += positions.length
  }

  function build(start, end) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (let i = start; i < end; i++) {
      const j = faces[i]
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], p[j + k])
        hi[k] = Math.max(hi[k], p[j + k])
      }
    }
    if (end - start <= 24) return { lo, hi, start, end }
    let axis = 0
    for (let k = 1; k < 3; k++) if (hi[k] - lo[k] > hi[axis] - lo[axis]) axis = k
    const split = (lo[axis] + hi[axis]) * 1.5
    let mid = start
    for (let i = start; i < end; i += 3) {
      if (p[faces[i] + axis] + p[faces[i + 1] + axis] + p[faces[i + 2] + axis] < split) {
        for (let k = 0; k < 3; k++) {
          const temp = faces[mid + k]
          faces[mid + k] = faces[i + k]
          faces[i + k] = temp
        }
        mid += 3
      }
    }
    // Bound recursion even for repeated triangles and extreme outliers.
    if (Math.min(mid - start, end - mid) < (end - start) / 8) mid = start + Math.floor((end - start) / 6) * 3
    return { lo, hi, left: build(start, mid), right: build(mid, end) }
  }

  function nearest(node, x, y, z, best) {
    if (node.left) {
      const a = boxSquared(node.left, x, y, z), b = boxSquared(node.right, x, y, z)
      if (Math.min(a, b) < best) best = nearest(a < b ? node.left : node.right, x, y, z, best)
      if (Math.max(a, b) < best) best = nearest(a < b ? node.right : node.left, x, y, z, best)
    } else {
      for (let i = node.start; i < node.end && best > 0; i += 3) {
        best = Math.min(best, triangleSquared(p, faces[i], faces[i + 1], faces[i + 2], x, y, z))
      }
    }
    return best
  }

  const root = build(0, faces.length)
  return (x, y, z) => Math.sqrt(nearest(root, x, y, z, Infinity))
}

function sample(source, target, output) {
  const distance = buildSurface(target)
  let max = 0
  for (const { positions: p, indices, slot } of source) {
    const values = output[slot] = new Float32Array(p.length / 3)
    for (let i = 0; i < values.length; i++) {
      values[i] = distance(p[3 * i], p[3 * i + 1], p[3 * i + 2])
      if (!Number.isFinite(values[i])) throw new Error('表面距离超出可计算范围')
    }
    // Shared accessors may include vertices only used by other primitives.
    if (indices) {
      for (const i of indices) max = Math.max(max, values[i])
    } else {
      for (const value of values) max = Math.max(max, value)
    }
  }
  return max
}

function group(meshes) {
  const groups = new Map()
  meshes.forEach((mesh, slot) => {
    if (!groups.has(mesh.id)) groups.set(mesh.id, [])
    groups.get(mesh.id).push({ ...mesh, slot })
  })
  return groups
}

// Unsigned sampled distances in assembly units, not a continuous surface maximum.
export function computeHeatmap(beforePacked, afterPacked, { uncertain = [] } = {}) {
  const before = Array(beforePacked.length).fill(null), after = Array(afterPacked.length).fill(null)
  const old = group(beforePacked), next = group(afterPacked), unknown = new Set(uncertain)
  const parts = []
  let max = null
  for (const id of new Set([...old.keys(), ...next.keys()])) {
    const a = old.get(id), b = next.get(id)
    const status = !a ? 'added' : !b ? 'removed' : unknown.has(id) ? 'uncertain' : 'compared'
    let peak = null
    if (status === 'compared') {
      peak = Math.max(sample(a, b, before), sample(b, a, after))
      max = Math.max(max ?? 0, peak)
    }
    parts.push({ id, status, max: peak })
  }
  return { before, after, max, parts }
}
