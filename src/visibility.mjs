import { BackSide, Box3, DoubleSide, Ray, Triangle, Vector3 } from 'three'

const hidden = { x: 0, y: 0, visible: false }
const trees = new WeakMap()

// The GLB loader produces one static mesh per primitive. Group consecutive
// triangles into small leaves without reordering the source face indices.
function readTriangle(geometry, i, triangle) {
  const { index, attributes: { position } } = geometry
  return index
    ? triangle.setFromAttributeAndIndices(position, index.getX(i), index.getX(i + 1), index.getX(i + 2))
    : triangle.setFromAttributeAndIndices(position, i, i + 1, i + 2)
}

function boundsTree(geometry) {
  if (trees.has(geometry)) return trees.get(geometry)
  const triangle = new Triangle()
  function build(start, end) {
    const box = new Box3()
    if (end - start > 3 * 24) {
      const mid = start + Math.floor((end - start) / 6) * 3
      const left = build(start, mid), right = build(mid, end)
      box.union(left.box).union(right.box)
      return { box, left, right }
    }
    for (let i = start; i < end; i += 3) {
      const { a, b, c } = readTriangle(geometry, i, triangle)
      box.expandByPoint(a).expandByPoint(b).expandByPoint(c)
    }
    return { box, start, end }
  }
  const tree = build(0, (geometry.index ?? geometry.attributes.position).count)
  trees.set(geometry, tree)
  return tree
}

// Visibility and picking use the same triangle winding. Tests run in mesh
// coordinates so mirrored and nonuniform transforms need no special handling.
export function createProjector(meshes, span) {
  const records = meshes.map(mesh => ({ mesh, inverse: mesh.matrix.clone().invert() }))
  const owners = new Map(records.map(record => [record.mesh.userData.mesh, record]))
  const ray = new Ray(), triangle = new Triangle(), point = new Vector3()
  const world = new Vector3(), ndc = new Vector3(), direction = new Vector3()
  const epsilon = span * 1e-8

  function nearest(node, geometry, side) {
    if (!ray.intersectsBox(node.box)) return Infinity
    if (node.left) return Math.min(nearest(node.left, geometry, side), nearest(node.right, geometry, side))
    let distance = Infinity
    for (let i = node.start; i < node.end; i += 3) {
      const { a, b, c } = readTriangle(geometry, i, triangle)
      const hit = side === BackSide ? ray.intersectTriangle(c, b, a, true, point)
        : ray.intersectTriangle(a, b, c, side !== DoubleSide, point)
      if (hit) distance = Math.min(distance, ray.origin.distanceToSquared(hit))
    }
    return distance
  }

  function depthDelta({ mesh, inverse }, depth) {
    // Assembly matrices are immutable. Only the per-part translation changes,
    // including between restore() and the next renderer matrix update.
    ray.origin.copy(world).sub(mesh.parent.position).addScaledVector(direction, -depth)
    ray.direction.copy(direction)
    ray.applyMatrix4(inverse)
    if (!ray.intersectsBox(mesh.geometry.boundingBox)) return Infinity
    const distance = nearest(boundsTree(mesh.geometry), mesh.geometry, mesh.material.side)
    if (!Number.isFinite(distance)) return Infinity
    ray.at(Math.sqrt(distance), point).applyMatrix4(mesh.matrix).add(mesh.parent.position)
    return point.sub(world).dot(direction)
  }

  return function project(anchor, camera, width, height) {
    const owner = owners.get(anchor?.mesh)
    if (!owner || owner.mesh.userData.id !== anchor.id || owner.mesh.userData.node !== anchor.node) return hidden
    world.fromArray(anchor.assembled).add(owner.mesh.parent.position)
    ndc.copy(world).applyMatrix4(camera.matrixWorldInverse)
    const depth = -ndc.z - camera.near
    ndc.applyMatrix4(camera.projectionMatrix)
    if (Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z)) > 1) return hidden
    direction.set(0, 0, -1).transformDirection(camera.matrixWorld)
    // The first surface of the original primitive must still be at the pin.
    // Another triangle of the same mesh can hide it, as can a different part.
    if (Math.abs(depthDelta(owner, depth)) > epsilon) return hidden
    for (const record of records) {
      if (record !== owner && depthDelta(record, depth) < -epsilon) return hidden
    }
    return { x: (1 + ndc.x) * width / 2, y: (1 - ndc.y) * height / 2, visible: true }
  }
}
