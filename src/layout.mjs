// All layout calculations use CSS pixels and orthographic camera space.
// Translations are always measured from the immutable assembly.
import { Box3, Vector3 } from 'three'

const zero = new Vector3()
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))

function projected(piece, inverse, shift = zero) {
  const box = new Box3()
  const p = new Vector3()
  for (const corner of piece.corners) {
    box.expandByPoint(p.copy(corner).add(shift).applyQuaternion(inverse))
  }
  return box
}

export function frame(pieces, orientation, offsets, w, h) {
  const inverse = orientation.clone().invert()
  const box = new Box3()
  for (const item of pieces) box.union(projected(item, inverse, offsets.get(item.id)))
  const { x, y, z } = box.getSize(new Vector3())
  const span = Math.max(x, y, z)
  const pixels = Math.min(w / Math.max(x, span * .03), h / Math.max(y, span * .03))
  return {
    target: box.getCenter(new Vector3()).applyQuaternion(orientation),
    zoom: pixels * 1.50 / h,
    offsets
  }
}

// Keep cells fixed while orbiting. Only the shared scale depends on the
// projected geometry, so a side view won't shuffle parts into different rows.
export function grid(pieces, orientation, target, w, h) {
  const inverse = orientation.clone().invert()
  const bounds = pieces.map(piece => projected(piece, inverse))
  const n = pieces.length
  const max = new Vector3()
  for (const box of bounds) max.max(box.getSize(new Vector3()))
  const minExtent = Math.max(max.x, max.y, max.z) * .02
  const W = w * .94, H = h * .92
  let best = -Infinity, layout
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const dx = W / cols, dy = H / rows
    const caption = Math.min(26, dy * .40)
    const area = Math.min(dx / 1.25, dy - caption)
    const score = area * (.65 + .35 * n / (cols * rows)) * Math.min(1, dy / 46, dx / 52)
    if (score > best) {
      best = score
      layout = { cols, dy, dx, caption }
    }
  }

  const { cols, dx, dy, caption } = layout
  const scale = Math.min(dx * .81 / Math.max(max.x, minExtent),
    (dy - caption) * .85 / Math.max(max.y, minExtent))
  const offsets = new Map(), labels = new Map()
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols), count = Math.min(cols, n - row * cols)
    const x = (i % cols + .5 - count / 2) * dx
    const y = (row + .5) * dy - H / 2
    const center = bounds[i].getCenter(new Vector3())
    const delta = new Vector3(x / scale, (-y + caption / 2) / scale, 0)
      .sub(center).applyQuaternion(orientation).add(target)
    offsets.set(pieces[i].id, delta)
    labels.set(pieces[i].id, {
      x: w / 2 + x, y: h / 2 + y + (dy - caption) / 2,
      maxWidth: Math.max(1, dx - 6), visible: caption >= 20 && dx >= 32
    })
  }
  return { target: target.clone(), zoom: 2 * scale / h, offsets, labels }
}

// Search for a clear parking position. The camera and every other part are
// fixed, even when there is insufficient space to completely avoid overlap.
export function park(id, pieces, camera, offsets, w, h, span) {
  const inverse = camera.quaternion.clone().invert()
  const unit = 2 / (h * camera.zoom)
  const origin = camera.position.clone().applyQuaternion(inverse)
  const boxes = new Map()
  for (const part of pieces) {
    const b = projected(part, inverse, offsets.get(part.id))
    const c = b.getCenter(new Vector3()).sub(origin)
    const size = b.getSize(new Vector3())
    boxes.set(part.id, { x: w / 2 + c.x / unit, y: h / 2 - c.y / unit,
      rx: size.x / (2 * unit), ry: size.y / (2 * unit) })
  }
  const self = boxes.get(id)
  const { x, y, rx, ry } = self
  const gap = Math.min(w, h) * .033
  const rangeX = Math.max(0, w / 2 - gap - rx)
  const rangeY = Math.max(0, h / 2 - gap - ry)
  const preferred = x < w / 2 ? -1 : 1
  const step = Math.max(10, w / 35, h / 35)
  let best = Infinity, shift = new Vector3()
  for (let j = -rangeY; j < rangeY + step; j += step) {
    for (let i = -rangeX; i < rangeX + step; i += step) {
      const u = w / 2 + Math.min(i, rangeX)
      const v = h / 2 + Math.min(j, rangeY)
      const dx = u - x, dy = v - y
      const length = Math.hypot(dx, dy)
      let cost = length + .46 * Math.abs(dy) - .20 * preferred * dx
      cost += Math.max(0, Math.min(160, Math.min(w, h) * .27) - length) * 9
      for (const [key, b] of boxes) {
        const ox = clamp(rx + b.rx + gap - Math.abs(u - b.x), 0, 2 * Math.min(rx, b.rx) + gap)
        const oy = clamp(ry + b.ry + gap - Math.abs(v - b.y), 0, 2 * Math.min(ry, b.ry) + gap)
        cost += ox * oy / ((2 * rx + gap) * (2 * ry + gap)) * (offsets.has(key) ? 5000 : 1800)
      }
      if (cost < best) {
        best = cost
        shift.set(dx * unit, -dy * unit, span * .23)
      }
    }
  }
  return shift.applyQuaternion(camera.quaternion)
}
