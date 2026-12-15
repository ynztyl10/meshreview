import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as T from 'three'
import { createProjector } from '../src/visibility.mjs'

function part(node, geometry) {
  geometry.computeBoundingBox()
  const mesh = new T.Mesh(geometry)
  mesh.userData = { id: 'part' + node, node, mesh: node + '/0' }
  new T.Group().add(mesh)
  return mesh
}

function cameraAt(x, y, z) {
  const camera = new T.OrthographicCamera(-2, 2, 2, -2, .1, 30)
  camera.position.set(x, y, z)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

function pick(mesh, camera, x = 0, y = 0) {
  mesh.parent.updateMatrixWorld(true)
  const ray = new T.Raycaster()
  ray.setFromCamera({ x, y }, camera)
  const [hit] = ray.intersectObject(mesh, false)
  return { ...mesh.userData, face: hit.faceIndex,
    local: mesh.worldToLocal(hit.point.clone()).toArray(),
    assembled: hit.point.sub(mesh.parent.position).toArray() }
}

test('a pin stays on its picked surface and disappears behind the same mesh when flipped', () => {
  const mesh = part(1, new T.BoxGeometry(1, 1, 1).toNonIndexed())
  mesh.material.side = T.DoubleSide
  mesh.scale.set(-1.25, .72, 1.24)
  mesh.rotation.set(.12, .07, .91)
  const front = cameraAt(3, 2, 8)
  const pin = pick(mesh, front)
  const project = createProjector([mesh], 3)
  const p = project(pin, front, 800, 800)
  assert.ok(p.visible && Math.abs(p.x - 400) < 1e-8 && Math.abs(p.y - 400) < 1e-8)
  assert.equal(project(pin, cameraAt(-3, -2, -8), 800, 800).visible, false)
  assert.equal(project(pin, front, 800, 800).visible, true)
})

test('an open single-sided primitive is invisible from behind even without another surface', () => {
  const mesh = part(1, new T.PlaneGeometry())
  const front = cameraAt(0, 0, 8), back = cameraAt(0, 0, -8)
  const pin = pick(mesh, front)
  const project = createProjector([mesh], 2)
  assert.equal(project(pin, front, 800, 800).visible, true)
  assert.equal(project(pin, back, 800, 800).visible, false)
  assert.equal(project({ ...pin, mesh: '1/1' }, front, 800, 800).visible, false)
})

test('shared geometry occludes only in front, and both pins and occluders follow part translations immediately', () => {
  const geometry = new T.BoxGeometry(.5, .5, .5)
  const base = part(1, geometry), cover = part(2, geometry)
  const front = cameraAt(0, 0, 8)
  const pin = pick(base, front)
  const project = createProjector([base, cover], 3)
  const projected = () => project(pin, front, 800, 800)
  cover.parent.position.z = 1
  assert.equal(projected().visible, false)
  cover.parent.position.x = -1
  assert.deepEqual(projected(), { x: 400, y: 400, visible: true })
  base.parent.position.x = -1
  assert.equal(projected().visible, false)
  cover.parent.position.z = -1
  assert.deepEqual(projected(), { x: 200, y: 400, visible: true })
  base.parent.position.x = 3
  assert.equal(projected().visible, false)
  base.parent.position.set(0, 0, 0)
  cover.parent.position.set(0, 0, 10)
  assert.equal(projected().visible, true)
  cover.parent.position.z = 1
  assert.equal(projected().visible, false)
})

test('200 pins reuse triangle bounds and skip unrelated faces', () => {
  const geometry = new T.PlaneGeometry(2, 2, 64, 64)
  const mesh = part(1, geometry)
  const camera = cameraAt(0, 0, 8)
  const project = createProjector([mesh], 3)
  const pins = Array.from({ length: 200 }, (_, i) =>
    pick(mesh, camera, (i % 20 - 9.5) / 20, (Math.floor(i / 20) - 4.5) / 10))
  project(pins[0], camera, 800, 800)
  const position = geometry.attributes.position
  const readX = position.getX.bind(position)
  let reads = 0
  position.getX = i => { reads++; return readX(i) }
  for (const pin of pins) assert.ok(project(pin, camera, 800, 800).visible)
  assert.ok(reads < 200 * geometry.index.count / 8, 'too many triangle reads: ' + reads)
})
