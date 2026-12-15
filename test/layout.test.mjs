import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Box2, Box3, BufferGeometry, Float32BufferAttribute, Group, Mesh, OrthographicCamera, Vector2, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { frame, grid, park } from '../src/layout.mjs'
import { inspectModel } from '../src/model.mjs'
import { assembly, orientation, comparisonFrame } from '../src/viewer.mjs'

const bytes = await readFile(new URL('../examples/pocket/pocket.glb', import.meta.url))
const manifest = JSON.parse(await readFile(new URL('../examples/pocket/parts.json', import.meta.url)))
const { parts } = await inspectModel(bytes, manifest)
const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '')
const { pieces, span } = assembly(gltf, parts)

function cameraFor(plan, rotation, w, h, extent = span) {
  const camera = new OrthographicCamera(-w / h, w / h, 1, -1, .001 * extent, 60 * extent)
  camera.quaternion.copy(rotation)
  camera.position.set(0, 0, 6 * extent).applyQuaternion(rotation).add(plan.target)
  camera.zoom = plan.zoom
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

function boxFor(piece, camera, offset = new Vector3()) {
  const box = new Box3()
  for (const corner of piece.corners) box.expandByPoint(corner.clone().add(offset).project(camera))
  const view = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1))
  assert.ok(view.containsBox(box), piece.id + ' outside camera frustum')
  return box
}

test('unused distant vertices do not shrink the rendered triangle in the viewer or heatmap', () => {
  const position = new Float32BufferAttribute([0, 0, 0, 0, 0, 10000, 1, 0, 0, 0, 1, 0], 3)
  const geometry = new BufferGeometry().setAttribute('position', position).setIndex([0, 2, 3])
  geometry.computeBoundingBox() // As with loader-supplied bounds, this includes the unused vertex.
  const triangle = new Mesh(geometry)
  const scene = new Group().add(triangle)
  const parser = { associations: new Map([[triangle, { nodes: 0 }]]) }
  const model = assembly({ scene, parser }, [{ id: 'triangle', nodes: [0] }])
  const corners = Array.from(geometry.index.array, i => new Vector3().fromBufferAttribute(position, i))
  const rotation = orientation('iso'), w = 800, h = 500
  for (const view of [model, comparisonFrame([{ corners }], model.pieces)]) {
    const plan = frame(view.pieces, rotation, new Map(), w, h)
    const camera = cameraFor(plan, rotation, w, h, view.span)
    const size = boxFor({ id: 'triangle', corners }, camera).getSize(new Vector3())
    const width = size.x * w / 2, height = size.y * h / 2
    assert.ok(width > 200 && height > 200, 'projected triangle ' + width + ' × ' + height + ' px')
  }
  assert.equal(geometry.boundingBox.max.z, 10000)
})

test('heatmap framing keeps both versions inside the same frustum after a 20x rescale and translation', () => {
  const shift = new Vector3(80, 4, -180)
  const revised = pieces.map(({id, corners}) => ({
    id, corners:corners.map(corner => corner.clone().multiplyScalar(20).add(shift))
  }))
  const both = comparisonFrame(pieces, revised)
  const rotation = orientation('iso')
  const plan = frame(both.pieces, rotation, new Map(), 800, 500)
  const camera = cameraFor(plan, rotation, 800, 500, both.span)
  for (const part of [...pieces, ...revised]) boxFor(part, camera)
})

// CSS canvas sizes for the desktop and narrow browser regression viewports.
for (const [w, h] of [[1045, 660], [378, 337]]) {
  for (const view of ['iso', 'front', 'left', 'back', 'right', 'top', 'bottom']) {
    test('pocket geometry fits assembled, individually detached and expanded · ' + view + ' ' + w + '×' + h, () => {
      const rotation = orientation(view)
      const assembled = frame(pieces, rotation, new Map(), w, h)
      const camera = cameraFor(assembled, rotation, w, h)
      for (const piece of pieces) {
        boxFor(piece, camera)
        const shift = park(piece.id, pieces, camera, new Map(), w, h, span)
        boxFor(piece, camera, shift)
      }
      const expanded = grid(pieces, rotation, assembled.target, w, h)
      const overview = cameraFor(expanded, rotation, w, h)
      const boxes = []
      for (const piece of pieces) {
        const box = boxFor(piece, overview, expanded.offsets.get(piece.id))
        const screen = new Box2(new Vector2(box.min.x, box.min.y), new Vector2(box.max.x, box.max.y))
        assert.ok(boxes.every(other => !screen.intersectsBox(other)), piece.id + ' overlaps another part')
        boxes.push(screen)
        const label = expanded.labels.get(piece.id)
        assert.ok(label.visible && label.y + 10 <= h)
        assert.ok(label.x >= label.maxWidth / 2 && label.x + label.maxWidth / 2 <= w)
        assert.ok(label.y - 10 > (1 - box.min.y) * h / 2, piece.id + ' label overlaps part')
      }
    })
  }
}
