import { failure } from './errors.mjs'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { frame, grid, park } from './layout.mjs'
import { createProjector } from './visibility.mjs'
import { packSurface } from './heatmap.mjs'
import { paintSurfaces } from './heat-render.mjs'

const directions = {
  front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0],
  top: [0, 1, 1e-6], bottom: [0, -1, 1e-6], iso: [.48, .28, 1]
}
const palettes = {
  soft: [0xf3f1ec, 0xc3c1bc], gray: [0x96999c, 0x7a7e82],
  dark: [0x393e48, 0x1d2026], light: [0xffffff, 0xe8ecef]
}
const origin = new T.Vector3()
const hidden = { x: 0, y: 0, visible: false }
const vector = xyz => new T.Vector3().fromArray(xyz)

export function orientation(name) {
  const dir = vector(directions[name])
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(dir, origin, T.Object3D.DEFAULT_UP))
}

function studio(scene, renderer) {
  const room = new RoomEnvironment()
  const pmrem = new T.PMREMGenerator(renderer)
  const environment = pmrem.fromScene(room, .045)
  room.dispose()
  pmrem.dispose()
  scene.environment = environment.texture
  scene.environmentIntensity = .68
  const key = new T.DirectionalLight(0xfff7ed, 1.85)
  const rim = new T.DirectionalLight(0xeaf4ff, .95)
  key.position.set(-3, 5, 4)
  rim.position.set(4, 2, -3)
  scene.add(key, rim, new T.HemisphereLight(0xffffff, 0xdedbd5, .4))

  // Draw the backdrop into the same color buffer used for issue screenshots.
  const uniforms = { center: { value: new T.Color() }, edge: { value: new T.Color() } }
  const backdrop = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false,
    vertexShader: `varying vec2 v;
      void main() { v = uv; gl_Position = vec4(position.xy, 1., 1.); }`,
    fragmentShader: `varying vec2 v;
      uniform vec3 center, edge;
      void main() {
        float d = length((v - vec2(.48, .61)) * vec2(1.06, .96));
        gl_FragColor = vec4(mix(center, edge, smoothstep(.03, .78, d)), 1.);
        #include <colorspace_fragment>
      }`
  }))
  backdrop.frustumCulled = false
  backdrop.renderOrder = -100
  scene.add(backdrop)
  return {
    set(name) {
      uniforms.center.value.setHex(palettes[name][0])
      uniforms.edge.value.setHex(palettes[name][1])
    },
    dispose() {
      backdrop.geometry.dispose()
      backdrop.material.dispose()
      environment.dispose()
    }
  }
}

function release(root) {
  const resources = new Set()
  root.traverse(obj => {
    if (!obj.isMesh) return
    resources.add(obj.geometry)
    for (const mat of [obj.material].flat()) {
      resources.add(mat)
      for (const value of Object.values(mat)) if (value?.isTexture) resources.add(value)
    }
  })
  for (const item of resources) {
    item.dispose()
    if (item.isTexture) item.source.data?.close?.()
  }
}

// A glTF position accessor can be shared by primitives with disjoint indices.
// Its loader-supplied bounding box covers the whole accessor.
function primitiveBounds({ index, attributes: { position }, boundingBox }) {
  if (!index) return boundingBox ?? new T.Box3().setFromBufferAttribute(position)
  const box = new T.Box3(), point = new T.Vector3()
  for (let i = 0; i < index.count; i++) {
    box.expandByPoint(point.fromBufferAttribute(position, index.getX(i)))
  }
  return box
}

// Flatten the static glTF hierarchy once. A parent mesh and its child can be
// separate parts, and the same geometry/material can appear at many nodes.
export function assembly({ scene, parser }, parts) {
  const pieces = parts.map(({ id }) => ({ id, group: new T.Group(), corners: [] }))
  const owners = new Map()
  parts.forEach(({ nodes }, i) => nodes.forEach(node => owners.set(node, pieces[i])))
  const meshes = [], bounds = new T.Box3(), localBounds = new Map()
  scene.updateMatrixWorld(true)
  scene.traverse(source => {
    if (!source.isMesh) return
    let node
    for (let p = source; p && node == null; p = p.parent) node = parser.associations.get(p)?.nodes
    const piece = owners.get(node)
    if (!piece) throw failure('UNBOUND_MESH')
    const mesh = new T.Mesh(source.geometry, source.material)
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(source.matrixWorld)
    const primitive = parser.associations.get(source)?.primitives ?? 0
    mesh.userData = { id: piece.id, node, mesh: node + '/' + primitive }
    piece.group.add(mesh)
    meshes.push(mesh)
    if (!localBounds.has(mesh.geometry)) localBounds.set(mesh.geometry, primitiveBounds(mesh.geometry))
    const { min, max } = localBounds.get(mesh.geometry)
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
      const corner = new T.Vector3(x, y, z).applyMatrix4(mesh.matrix)
      piece.corners.push(corner)
      bounds.expandByPoint(corner)
    }
  })
  const span = bounds.getSize(new T.Vector3()).length()
  if (!(span > 0 && Number.isFinite(span)) || pieces.some(p => !p.corners.length)) {
    throw failure('INVALID_EXTENT')
  }
  return { pieces, meshes, span }
}

export function comparisonFrame(original, candidate) {
  const corners = [...original, ...candidate].flatMap(piece => piece.corners)
  const span = new T.Box3().setFromPoints(corners).getSize(new T.Vector3()).length()
  return { pieces:[{ corners }], span }
}

export function createViewer(canvas, { onPick = () => {}, onChange = () => {}, compareAgainst } = {}) {
  const scene = new T.Scene()
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.toneMapping = T.NeutralToneMapping
  const lighting = studio(scene, renderer)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1)
  camera.position.z = 6
  const controls = new OrbitControls(camera, canvas)
  controls.rotateSpeed = .75
  controls.zoomSpeed = 1.1
  const loader = new GLTFLoader(new T.LoadingManager().setURLModifier(url => {
    if (!url.startsWith('blob:')) throw failure('EXTERNAL_RESOURCE')
    return url
  }))
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const ray = new T.Raycaster()
  const detached = new Map()
  let pieces = [], meshes = [], span = 1, model, generation = 0
  let width = 0, height = 0, view = 'iso', background = 'soft'
  let expanded = false, saved, labels, motion, request, disposed = false
  let press, selected, projector, overlay, commonFrame
  lighting.set(background)

  // The highlight has its own material. Source materials, including shared
  // glTF materials, must stay untouched when a single instance is selected.
  const outline = new T.ShaderMaterial({
    side: T.BackSide, transparent: true, depthWrite: false,
    uniforms: { pixel: { value: new T.Vector2() } },
    vertexShader: `uniform vec2 pixel;
      void main() {
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        vec2 n = (normalMatrix * normal).xy;
        p.xy += pixel * n / max(length(n), .00001) * p.w;
        gl_Position = p;
      }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(.07, .88, .73, .92); }'
  })
  function select(id) {
    selected?.clear()
    selected?.removeFromParent()
    selected = null
    const piece = pieces.find(p => p.id === id)
    if (piece) {
      selected = new T.Group()
      for (const mesh of piece.group.children) {
        const edge = new T.Mesh(mesh.geometry, outline)
        edge.matrixAutoUpdate = false
        edge.matrix.copy(mesh.matrix)
        selected.add(edge)
      }
      piece.group.add(selected)
    }
    invalidate()
  }

  function finishMotion() {
    if (!motion) return
    motion.step(1)
    motion = null
    invalidate()
  }
  function capture({ hideSelection = false } = {}) {
    finishMotion()
    // Only suppress the outline for this frame. Never change the selected part.
    const outlineGroup = hideSelection && selected
    const visible = outlineGroup?.visible
    if (outlineGroup) outlineGroup.visible = false
    try {
      renderer.render(scene, camera)
      return canvas
    } finally {
      if (outlineGroup) {
        outlineGroup.visible = visible
        invalidate()
      }
    }
  }
  function invalidate() {
    if (!disposed && !request) request = requestAnimationFrame(draw)
  }
  function draw(now) {
    request = null
    if (motion) {
      const t = T.MathUtils.clamp((now - motion.start) / motion.duration, 0, 1)
      motion.step(t * t * (3 - 2 * t))
      if (t >= 1) motion = null
      else invalidate()
    }
    renderer.render(scene, camera)
    onChange()
  }

  function pose() {
    return { position: camera.position.clone(), target: controls.target.clone(),
      rotation: camera.quaternion.clone(), zoom: camera.zoom, view }
  }
  function destination(rotation) {
    const plan = expanded
      ? grid(pieces, rotation, controls.target, width, height)
      : frame(commonFrame?.pieces ?? pieces, rotation, detached, width, height)
    const position = new T.Vector3(0, 0, 6 * span).applyQuaternion(rotation).add(plan.target)
    return { ...plan, rotation, position }
  }
  function move(to, duration = 360) {
    const from = pose(), starts = pieces.map(p => p.group.position.clone())
    const distance = from.position.distanceTo(from.target)
    const finalDistance = to.position.distanceTo(to.target)
    const turningGrid = labels && to.labels
    labels = to.labels
    controls.enablePan = controls.enableZoom = !expanded
    function step(t) {
      camera.quaternion.slerpQuaternions(from.rotation, to.rotation, t)
      const plan = turningGrid && t < 1 ? grid(pieces, camera.quaternion, to.target, width, height) : to
      camera.zoom = turningGrid ? plan.zoom : T.MathUtils.lerp(from.zoom, to.zoom, t)
      // Keep screen trajectories linear when framing changes with the layout.
      const a = turningGrid ? 1 : t * to.zoom / camera.zoom
      controls.target.lerpVectors(from.target, to.target, a)
      camera.position.set(0, 0, T.MathUtils.lerp(distance, finalDistance, t))
        .applyQuaternion(camera.quaternion).add(controls.target)
      if (t === 1) camera.position.copy(to.position)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      pieces.forEach((piece, i) => {
        const offset = plan.offsets.get(piece.id) ?? origin
        if (a === 1) piece.group.position.copy(offset)
        else piece.group.position.lerpVectors(starts[i], offset, a)
      })
    }
    if (duration && !reducedMotion.matches) motion = { start: performance.now(), duration, step, to, turningGrid }
    else { motion = null; step(1) }
    invalidate()
  }

  function fit() {
    if (model) move(destination(camera.quaternion.clone()))
  }
  function setView(name) {
    if (!model || !Object.hasOwn(directions, name)) return
    view = name
    move(destination(orientation(view)))
  }
  function reset(duration = 390) {
    if (!model) return
    detached.clear()
    saved = null
    expanded = false
    view = 'iso'
    select(null)
    move(destination(orientation(view)), duration)
  }
  function toggle(id) {
    if (expanded || !pieces.some(p => p.id === id)) return
    if (!detached.delete(id)) detached.set(id, park(id, pieces, camera, detached, width, height, span))
    move({ ...pose(), offsets: detached }, 265)
  }
  function layout(enabled) {
    if (!model || expanded === enabled) return
    if (enabled) saved = pose()
    expanded = enabled
    if (!expanded && saved) {
      view = saved.view
      move({ ...saved, offsets: detached }, 425)
    } else {
      move(destination(camera.quaternion.clone()), 425)
    }
  }
  function setBackground(name) {
    if (!Object.hasOwn(palettes, name)) return
    background = name
    lighting.set(name)
    invalidate()
  }
  controls.addEventListener('start', finishMotion)
  controls.addEventListener('change', () => {
    view = 'free'
    if (expanded) move(destination(camera.quaternion.clone()), 0)
    else invalidate()
  })

  function resize() {
    if (width === canvas.clientWidth && height === canvas.clientHeight && width && height) return
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    renderer.setSize(width, height, false)
    outline.uniforms.pixel.value.set(4 / width, 4 / height)
    camera.right = width / height
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    if (model) {
      if (expanded) saved = null
      move(destination(camera.quaternion.clone()), 0)
    } else invalidate()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  function pointerDown(e) {
    press = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null
  }
  function pointerMove(e) {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) press = null
  }
  function pointerUp(e) {
    pointerMove(e)
    if (!press || press.id !== e.pointerId || !model) return
    press = null
    const rect = canvas.getBoundingClientRect()
    const x = 2 * (e.clientX - rect.left) / rect.width - 1
    const y = 1 - 2 * (e.clientY - rect.top) / rect.height
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    ray.near = camera.near
    ray.far = camera.far
    ray.setFromCamera({ x, y }, camera)
    const hit = ray.intersectObjects(meshes, false).find(hit => hit.object.visible)
    if (!hit) return onPick(null)
    const { object, point, faceIndex } = hit
    const local = object.worldToLocal(point.clone()).toArray()
    const assembled = point.sub(object.parent.position).toArray()
    onPick({ ...object.userData, face: faceIndex ?? null, local, assembled })
  }
  function cancel() { press = null }
  const events = { pointerdown: pointerDown, pointermove: pointerMove, pointerup: pointerUp, pointercancel: cancel }
  for (const [name, fn] of Object.entries(events)) canvas.addEventListener(name, fn)

  function project(anchor) {
    return projector?.(anchor, camera, width, height) ?? hidden
  }
  function label(id) {
    return expanded && (!motion || motion.turningGrid) ? labels?.get(id) ?? hidden : hidden
  }
  function snapshot() {
    // A save can occur mid-transition. Persist the same final pose as capture().
    const { position, target, zoom } = motion?.to ?? pose()
    return {
      position: position.toArray(), target: target.toArray(), up: camera.up.toArray(),
      zoom, view, background, layout: expanded, detached: [...detached.keys()],
      offsets: Object.fromEntries([...detached].map(([key, p]) => [key, p.toArray()]))
    }
  }
  function restore(state) {
    if (!model) return
    setBackground(state.background)
    saved = null
    expanded = state.layout
    view = state.view
    detached.clear()
    for (const id of state.detached) {
      if (Object.hasOwn(state.offsets, id)) detached.set(id, vector(state.offsets[id]))
    }
    const target = vector(state.target), position = vector(state.position)
    const rotation = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(position, target, camera.up))
    if (expanded) {
      controls.target.copy(target)
      move(destination(rotation), 0)
    } else move({ target, position, rotation, offsets: detached, zoom: state.zoom }, 0)
  }

  function heatmap(values) {
    select(null)
    overlay?.dispose()
    overlay = paintSurfaces(meshes, values)
    return (limit, colors, only) => {
      overlay.update(limit, colors, only)
      invalidate()
    }
  }
  function clear() {
    if (!model) return
    select(null)
    overlay?.dispose()
    overlay = null
    for (const part of pieces) scene.remove(part.group)
    release(model)
    model = null
    pieces = []
    meshes = []
    projector = null
    motion = null
    detached.clear()
  }
  async function load(input, parts) {
    const version = ++generation
    const bytes = ArrayBuffer.isView(input)
      ? input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) : input
    const gltf = await loader.parseAsync(bytes, '')
    let next
    try {
      if (disposed || version !== generation) throw failure('LOAD_CANCELLED')
      next = assembly(gltf, parts)
    } catch (error) {
      release(gltf.scene)
      throw error
    }
    clear()
    model = gltf.scene
    pieces = next.pieces
    meshes = next.meshes
    // A comparison viewer alternates between exactly two versions. Frame the
    // union once so a large rescale cannot clip the other version on switch.
    if (compareAgainst) commonFrame ??= comparisonFrame(compareAgainst, pieces)
    span = commonFrame?.span ?? next.span
    projector = createProjector(meshes, span)
    for (const piece of pieces) scene.add(piece.group)
    camera.near = .001 * span
    camera.far = 60 * span
    controls.minZoom = .005 / span
    controls.maxZoom = 400 / span
    reset(0)
  }
  function dispose() {
    disposed = true
    observer.disconnect()
    if (request) cancelAnimationFrame(request)
    for (const [name, fn] of Object.entries(events)) canvas.removeEventListener(name, fn)
    controls.dispose()
    clear()
    outline.dispose()
    lighting.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
  return { load, setView, fit, select, toggle, layout, reset: () => reset(), snapshot, restore, project, label,
    setBackground, capture, dispose, surfaces: () => packSurface(meshes), heatmap,
    framing: () => pieces.map(({ corners }) => ({ corners })) }
}
