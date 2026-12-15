import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BufferGeometry, Float32BufferAttribute, Group, InterleavedBuffer, InterleavedBufferAttribute,
  Mesh, PlaneGeometry, Triangle, Vector3
} from 'three'
import { computeHeatmap, packSurface } from '../src/heatmap.mjs'
import { assembly } from '../src/viewer.mjs'

function mesh(id, geometry = new PlaneGeometry(2, 2), z = 0) {
  const m = new Mesh(geometry)
  m.userData.id = id
  m.position.z = z
  m.updateMatrix()
  return m
}

function geometry(xyz) {
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(xyz, 3))
}

const compare = (a, b, options) => computeHeatmap(packSurface(a), packSurface(b), options)

test('a new dent is only sampled on the refined side and stays local to its vertex', () => {
  const smooth = mesh('plate'), dent = mesh('plate', new PlaneGeometry(2, 2, 2, 2))
  dent.geometry.attributes.position.setZ(4, -.25)
  const result = compare([smooth], [dent])
  assert.deepEqual(result.before, [new Float32Array(4)])
  assert.deepEqual(result.after, [Float32Array.of(0, 0, 0, 0, .25, 0, 0, 0, 0)])
  assert.deepEqual(result.parts, [{ id: 'plate', status: 'compared', max: .25 }])
  assert.equal(result.max, .25)
  const reverse = compare([dent], [smooth])
  assert.deepEqual(reverse.before, result.after)
  assert.deepEqual(reverse.after, result.before)
  assert.equal(reverse.max, .25)
})

test('indexed and unindexed retessellations have no heat, including rotated coplanar faces', () => {
  const a = mesh('plate'), b = mesh('plate', new PlaneGeometry(2, 2, 2, 2).toNonIndexed())
  for (const m of [a, b]) {
    m.rotateX(Math.PI / 5).rotateZ(Math.PI / 9)
    m.scale.set(-1.2, 5.6, .7)
    m.position.set(4, 1, 0)
    m.updateMatrix()
  }
  const result = compare([a], [b])
  assert.deepEqual(result.after, [new Float32Array(24)])
  assert.equal(result.max, 0)
})

test('flattened assembly preserves nonuniform scales, shared geometry and excludes inspection offsets', () => {
  const scene = new Group(), parent = new Group(), shared = new PlaneGeometry(2, 2)
  const a = mesh('left', shared), b = mesh('right', shared, 1)
  parent.scale.set(2, .25, 3)
  parent.rotation.x = Math.PI / 2
  scene.add(parent)
  parent.add(a, b)
  const associations = new Map([[a, { nodes: 0 }], [b, { nodes: 1 }]])
  const { pieces, meshes } = assembly({ scene, parser: { associations } }, [
    { id: 'left', nodes: [0] }, { id: 'right', nodes: [1] }
  ])
  const packed = packSurface(meshes)
  const transfer = packed.flatMap(p => [p.positions.buffer, p.indices.buffer])
  const snapshot = structuredClone(packed, { transfer })
  assert.equal(packed[0].positions.byteLength, 0)
  assert.equal(shared.index.array.length, 6)
  assert.equal(shared.attributes.position.array.length, 12)
  pieces[0].group.position.x = 200
  pieces[0].group.updateMatrixWorld()
  meshes[1].matrix.premultiply(parent.matrix.clone().makeTranslation(0, -3, 0))
  const result = computeHeatmap(snapshot, packSurface(meshes))
  assert.deepEqual(result.before, [new Float32Array(4), Float32Array.of(3, 3, 3, 3)])
  assert.deepEqual(result.after, result.before)
  assert.equal(result.max, 3)
  assert.deepEqual(Array.from(snapshot[1].positions.slice(0, 2)), [-2, -3])
})

test('a single part spans multiple primitives in either order, and coincident other IDs never match', () => {
  const shared = new PlaneGeometry(2, 2)
  const a = mesh('A', shared, 0), b = mesh('B', shared, 0), c = mesh('A', shared, 5)
  const result = compare([a, b, c], [c, mesh('A', shared, 2), b])
  assert.deepEqual(result.before.map(v => v[0]), [2, 0, 0])
  assert.deepEqual(result.after.map(v => v[0]), [0, 2, 0])
  assert.deepEqual(result.parts.map(p => [p.id, p.max]), [['A', 2], ['B', 0]])
})

test('unknown binding and one-sided parts have no distances or measurable maximum', () => {
  const a = mesh('A'), b = mesh('B'), c = mesh('C')
  const result = compare([a, b], [c, a], { uncertain: ['A', 'C'] })
  assert.deepEqual(result, {
    before: [null, null], after: [null, null], max: null,
    parts: [
      { id: 'A', status: 'uncertain', max: null },
      { id: 'B', status: 'removed', max: null },
      { id: 'C', status: 'added', max: null }
    ]
  })
})

test('quantized interleaved input and tiny offsets far from the origin keep their precision', () => {
  const buffer = new InterleavedBuffer(new Int16Array([5, 0, 0, 0, 6, 32767, 0, 0, 7, 0, 32767, 0]), 4)
  const geo = new BufferGeometry().setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 1, true))
  const a = mesh('plane', geo, 2 ** 20), b = mesh('plane', geo, 2 ** 20 + 2 ** -20)
  const [packed] = packSurface([a])
  assert.equal(packed.indices, null)
  assert.equal(packed.positions[3], 1)
  assert.equal(packed.positions[7], 1)
  assert.equal(compare([a], [b]).max, 2 ** -20)
})

test('collapsed faces measure to the remaining segment or point even with duplicate corners', () => {
  const line = mesh('fold', geometry([0, 0, 0, 0, 0, 0, 2, 0, 0]))
  const point = mesh('fold', geometry([1, 1, 0, 1, 1, 0, 1, 1, 0]))
  const result = compare([line], [point])
  assert.deepEqual(result.after, [Float32Array.of(1, 1, 1)])
  assert.equal(result.max, Math.fround(Math.SQRT2))
})

test('vertices outside a primitive index range do not inflate its surface maximum', () => {
  const source = geometry([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 500]).setIndex([0, 1, 2])
  const result = compare([mesh('p', source)], [mesh('p', source)])
  assert.equal(result.max, 0)
  assert.equal(result.before[0].length, 4)
})

test('BVH distances match exhaustive Three.js triangle queries in both directions', () => {
  function surface(offset) {
    const geo = new PlaneGeometry(3, 5, 7, 6)
    const p = geo.attributes.position
    for (let i = 0; i < p.count; i++) p.setZ(i, .5 * Math.sin(i + offset))
    const m = mesh('test', geo)
    m.position.x = offset
    m.rotation.y = .2 * offset
    m.scale.set(.4, 1.7, 3)
    m.updateMatrix()
    return m
  }
  const a = packSurface([surface(0)]), b = packSurface([surface(1)])
  const result = computeHeatmap(a, b)
  function reference(source, target) {
    const p = new Vector3(), hit = new Vector3(), tri = new Triangle()
    const output = new Float32Array(source.positions.length / 3)
    for (let i = 0; i < output.length; i++) {
      p.fromArray(source.positions, 3 * i)
      let min = Infinity
      for (let j = 0; j < target.indices.length; j += 3) {
        tri.a.fromArray(target.positions, target.indices[j] * 3)
        tri.b.fromArray(target.positions, target.indices[j + 1] * 3)
        tri.c.fromArray(target.positions, target.indices[j + 2] * 3)
        min = Math.min(min, p.distanceTo(tri.closestPointToPoint(p, hit)))
      }
      output[i] = min
    }
    return output
  }
  assert.deepEqual(result.before[0], reference(a[0], b[0]))
  assert.deepEqual(result.after[0], reference(b[0], a[0]))
})

test('bad positions and face references cannot be reported as unchanged', () => {
  const broken = new PlaneGeometry(2, 2)
  broken.index.setX(2, 42)
  assert.throws(() => packSurface([mesh('test', broken)]), /索引越界/)
  broken.index.setX(2, 1)
  broken.attributes.position.setX(1, NaN)
  assert.throws(() => packSurface([mesh('test', broken)]), /坐标无效/)
})
