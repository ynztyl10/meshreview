import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BufferGeometry, Float32BufferAttribute, Group, InterleavedBuffer, InterleavedBufferAttribute,
  Mesh, PlaneGeometry, Triangle, Vector3
} from 'three'
import { computeHeatmap, packSurface } from '../src/heatmap.mjs'
import { paintSurfaces } from '../src/heat-render.mjs'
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

function rotatedPlate(subdivisions, offset) {
  const plate = mesh('plate', new PlaneGeometry(2, 2, subdivisions, subdivisions))
  plate.rotateX(Math.PI / 5).rotateZ(Math.PI / 9)
  plate.position.setScalar(offset)
  plate.updateMatrix()
  return plate
}

test('rotated coplanar retessellation stays cold after a large assembly translation', () => {
  for (const offset of [0, 1024, 2 ** 20]) {
    const result = compare([rotatedPlate(1, offset)], [rotatedPlate(2, offset)])
    assert.equal(result.max, 0, 'assembly offset ' + offset + ', peak ' + result.max)
    assert.deepEqual(result.before, [new Float32Array(4)])
    assert.deepEqual(result.after, [new Float32Array(9)])
  }
})

test('a real dent smaller than one world-coordinate ULP survives rotated retessellation', () => {
  const a = rotatedPlate(1, 2 ** 20), b = rotatedPlate(2, 2 ** 20)
  const depth = 2 ** -36
  b.geometry.attributes.position.setZ(4, -depth)
  const result = compare([mesh('unrelated'), a], [mesh('unrelated'), b])
  assert.ok(Math.abs(result.max - depth) < 1e-15, 'peak ' + result.max)
  assert.deepEqual(result.before[1], new Float32Array(4))
  assert.deepEqual(result.after[1], Float32Array.of(0, 0, 0, 0, result.max, 0, 0, 0, 0))
})

test('distant primitives of the same part retain local precision through BVH splits and reordering', () => {
  const near = rotatedPlate(3, 0), far = rotatedPlate(1, 2 ** 20), refined = rotatedPlate(2, 2 ** 20)
  assert.equal(compare([near, far], [refined, near]).max, 0)
  refined.geometry.attributes.position.setZ(4, 2 ** -36)
  const result = compare([near, far], [refined, near])
  assert.ok(Math.abs(result.after[0][4] - 2 ** -36) < 1e-15)
  assert.equal(result.after[0][4], result.max)
  assert.deepEqual(result.after[1], new Float32Array(16))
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
  const firstPoint = new Vector3().fromArray(snapshot[1].positions).add(new Vector3().fromArray(snapshot[1].translation))
  assert.deepEqual([firstPoint.x, firstPoint.y], [-2, -3])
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

test('filtering a missing counterpart keeps shared geometry and heat values isolated per instance', () => {
  const shared = new PlaneGeometry(2, 2)
  const plate = mesh('plate', shared), removed = mesh('removed', shared)
  const meshes = [plate, removed]
  const result = compare(meshes, [mesh('plate', shared, .25)])
  const overlay = paintSurfaces(meshes, result.before)
  const tint = [.8, .6, .9]
  overlay.update(0, new Map([['removed', tint]]), new Set(['removed']))
  assert.equal(plate.visible, false)
  assert.equal(removed.visible, true)
  assert.deepEqual(removed.material.uniforms.tint.value.toArray(), tint)
  assert.deepEqual(removed.geometry.attributes.deviation.array, new Float32Array(4))
  assert.equal(removed.geometry.attributes.normal, shared.attributes.normal)
  assert.equal(shared.attributes.deviation, undefined)
  overlay.update(result.max, new Map())
  assert.equal(plate.visible, true)
  assert.equal(plate.geometry.attributes.deviation.array, result.before[0])
  overlay.dispose()
  assert.equal(plate.geometry, shared)
  assert.equal(removed.geometry, shared)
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

test('packed world coordinates without translation still compare against translated surfaces', () => {
  const world = { id: 'p', positions: Float64Array.of(0, 0, 2048, 1, 0, 2048, 0, 1, 2048), indices: null }
  const triangle = geometry([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const local = packSurface([mesh('p', triangle, 2048 + 2 ** -40)])
  const original = structuredClone(local)
  assert.equal(computeHeatmap([world], local).max, 2 ** -40)
  assert.equal(computeHeatmap(local, [world]).max, 2 ** -40)
  assert.deepEqual(local, original)
  assert.equal(world.positions[2], 2048)
})

test('repeated collapsed faces split safely and measure to the remaining segment or point', () => {
  const repeated = Array(12).fill([0, 1, 2]).flat()
  const line = mesh('fold', geometry([0, 0, 0, 0, 0, 0, 2, 0, 0]).setIndex(repeated))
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

test('shared positions keep one deviation per original vertex and skip unused slots per primitive', () => {
  const position = new Float32BufferAttribute([
    0, 0, 0, 10, 0, 0, 1, 0, 0, 11, 0, 0, 0, 1, 0, 10, 1, 0, 0, 0, 10000
  ], 3)
  const left = new BufferGeometry().setAttribute('position', position).setIndex([4, 0, 2])
  const right = new BufferGeometry().setAttribute('position', position).setIndex([3, 5, 1])
  const original = [mesh('p', left), mesh('p', right)]
  const result = compare(original, [mesh('p', right, .5), mesh('p', left, .25)])
  assert.equal(result.max, .5)
  const l = Float32Array.of(.25, 0, .25, 0, .25, 0, 0)
  const r = Float32Array.of(0, .5, 0, .5, 0, .5, 0)
  assert.deepEqual(result.before, [l, r])
  assert.deepEqual(result.after, [r, l])

  const overlay = paintSurfaces(original, result.before)
  overlay.update(result.max, new Map())
  for (const [i, { geometry }] of original.entries()) {
    assert.equal(geometry.attributes.position, position)
    assert.equal(geometry.index, [left, right][i].index)
    assert.equal(geometry.attributes.deviation.array, result.before[i])
  }
  overlay.dispose()
  assert.equal(original[0].geometry, left)
  assert.equal(original[1].geometry, right)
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
  const a = [surface(0), surface(2)], b = [surface(1), surface(-1)]
  const result = compare(a, b)
  function reference(source, targets) {
    const world = (point, m, i) => point.fromBufferAttribute(m.geometry.attributes.position, i).applyMatrix4(m.matrix)
    const p = new Vector3(), hit = new Vector3(), tri = new Triangle()
    const output = new Float32Array(source.geometry.attributes.position.count)
    for (let i = 0; i < output.length; i++) {
      world(p, source, i)
      let min = Infinity
      for (const target of targets) {
        const { index } = target.geometry
        for (let j = 0; j < index.count; j += 3) {
          world(tri.a, target, index.getX(j))
          world(tri.b, target, index.getX(j + 1))
          world(tri.c, target, index.getX(j + 2))
          min = Math.min(min, p.distanceTo(tri.closestPointToPoint(p, hit)))
        }
      }
      output[i] = min
    }
    return output
  }
  assert.deepEqual(result.before, a.map(source => reference(source, b)))
  assert.deepEqual(result.after, b.map(source => reference(source, a)))
})

test('bad positions and face references cannot be reported as unchanged', () => {
  const broken = new PlaneGeometry(2, 2)
  broken.index.setX(2, 42)
  assert.throws(() => packSurface([mesh('test', broken)]), { code: 'SURFACE_INDEX' })
  broken.index.setX(2, 1)
  broken.attributes.position.setX(1, NaN)
  assert.throws(() => packSurface([mesh('test', broken)]), { code: 'SURFACE_POSITION' })
})
