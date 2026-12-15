import * as T from 'three'

// Interpolate the scalar distance BEFORE applying the color ramp. This keeps
// saturation adjustable even on a triangle spanning the entire legend.
const vertexShader = `
  attribute float deviation;
  varying float delta;
  varying vec3 cameraPoint;
  void main() {
    delta = deviation;
    vec4 p = modelViewMatrix * vec4(position, 1.);
    cameraPoint = p.xyz;
    gl_Position = projectionMatrix * p;
  }`

const fragmentShader = `
  uniform float ceiling;
  uniform vec3 tint;
  varying float delta;
  varying vec3 cameraPoint;
  // Display-referred colors, matching the legend on the sRGB canvas.
  vec3 ramp(float x) {
    vec3 c = mix(vec3(.18,.29,.46), vec3(.08,.73,.85), smoothstep(.0,.3,x));
    c = mix(c, vec3(.25,.91,.70), smoothstep(.30,.52,x));
    c = mix(c, vec3(1.,.84,.29), smoothstep(.52,.73,x));
    return mix(c, vec3(1.,.26,.15), smoothstep(.73,1.,x));
  }
  void main() {
    vec3 n = normalize(cross(dFdx(cameraPoint), dFdy(cameraPoint)));
    float light = .72 + .33 * max(dot(n, normalize(vec3(-.35,.48,.84))), 0.);
    vec3 color = tint.r < 0. ? ramp(delta / ceiling) : tint;
    gl_FragColor = vec4(color * light, 1.);
  }`

// Meshes in assembly() can share glTF geometry. Keep one private distance
// attribute per instance and leave all source attributes and materials intact.
export function paintSurfaces(meshes, values) {
  const ceiling = { value: 1 }
  const layers = meshes.map((mesh, i) => {
    const { geometry, material } = mesh
    const painted = new T.BufferGeometry()
    painted.setIndex(geometry.index)
    const { position, normal } = geometry.attributes
    painted.setAttribute('position', position)
    if (normal) painted.setAttribute('normal', normal)
    painted.setAttribute('deviation', new T.BufferAttribute(values[i] ?? new Float32Array(position.count), 1))
    const tint = { value: new T.Vector3(-1, -1, -1) }
    mesh.geometry = painted
    mesh.material = new T.ShaderMaterial({
      vertexShader, fragmentShader, uniforms: { ceiling, tint }, side: T.DoubleSide
    })
    return { mesh, geometry, material, tint }
  })
  return {
    update(limit, colors, only) {
      ceiling.value = limit > 0 ? limit : 1
      for (const { mesh, tint } of layers) {
        const { id } = mesh.userData
        mesh.visible = !only || only.has(id)
        tint.value.fromArray(colors.get(id) ?? [-1, -1, -1])
      }
    },
    dispose() {
      for (const { mesh, geometry, material } of layers) {
        mesh.geometry.dispose()
        mesh.material.dispose()
        Object.assign(mesh, { geometry, material, visible: true })
      }
    }
  }
}
