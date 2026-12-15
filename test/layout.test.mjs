import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Box2, Box3, OrthographicCamera, Vector2, Vector3 } from 'three'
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
