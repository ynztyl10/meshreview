import { report } from './report.mjs'
import { failure } from './errors.mjs'
// Review v1. Hits are observations. Only allowedIds describes a requested edit.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const SHA = /^[0-9a-f]{64}$/
const backgrounds = ['soft', 'gray', 'dark', 'light']
const views = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom', 'free']

/** @param {unknown} ok @param {import('./error-schema.mjs').ErrorCode} code */
function check(ok, code) {
  if (!ok) throw failure(code)
}

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const text = x => typeof x === 'string' && !!x.trim() && !/[\r\n\0]/.test(x)
const index = x => Number.isSafeInteger(x) && x >= 0
const instant = x => text(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x

function vector(v) {
  check(Array.isArray(v) && v.length === 3 &&
    [...v].every(x => Number.isFinite(x) && Math.abs(x) <= 1e30), 'INVALID_VECTOR')
  return [...v]
}

function ids(values, nodes) {
  check(Array.isArray(values) && new Set(values).size === values.length, 'INVALID_PART_IDS')
  for (const id of values) check(text(id) && (!nodes || nodes.has(id)), 'UNKNOWN_PART')
  return [...values]
}

function viewState(v, nodes) {
  check(record(v) && typeof v.layout === 'boolean' && record(v.offsets) &&
    backgrounds.includes(v.background) && views.includes(v.view), 'INVALID_VIEW')
  const position = vector(v.position), target = vector(v.target), up = vector(v.up)
  check(position.some((x, i) => x !== target[i]) && Math.hypot(...up) > 0 &&
    Number.isFinite(v.zoom) && v.zoom >= 1e-30 && v.zoom <= 1e30, 'INVALID_CAMERA')
  const offsets = Object.fromEntries(ids(Object.keys(v.offsets), nodes).map(id => [id, vector(v.offsets[id])]))
  const detached = ids(v.detached, nodes)
  check(detached.length===Object.keys(offsets).length && detached.every(id=>Object.hasOwn(offsets,id)), 'INVALID_OFFSETS')
  return { position, target, up, zoom: v.zoom, offsets, layout: v.layout,
    detached, background: v.background, view: v.view }
}

function modelInfo(model) {
  check(record(model) && text(model.name) && text(model.modelSha256) && SHA.test(model.modelSha256) &&
    (model.manifestSha256 === null || (text(model.manifestSha256) && SHA.test(model.manifestSha256))),
    'INVALID_DIGEST')
  const name = model.name.split(/[\\/]/).pop()
  check(text(name) && name !== '.' && name !== '..', 'INVALID_MODEL_NAME')
  check(Array.isArray(model.parts) && model.parts.length > 0, 'MISSING_PARTS')
  const owners = new Set()
  const parts = model.parts.map(p => {
    check(record(p) && text(p.id) && text(p.label) && Array.isArray(p.nodes) && p.nodes.length > 0, 'INVALID_PART')
    for (const n of p.nodes) {
      check(index(n) && !owners.has(n), 'INVALID_OWNER')
      owners.add(n)
    }
    return { id: p.id, label: p.label, nodes: [...p.nodes] }
  })
  ids(parts.map(p => p.id))
  return { name, modelSha256: model.modelSha256, manifestSha256: model.manifestSha256, parts }
}

function normalizeIssue(issue, nodes) {
  check(record(issue) && text(issue.id) && UUID.test(issue.id), 'INVALID_ISSUE_ID')
  const { id, createdAt, updatedAt, selectedId, note, image, reference = null } = issue
  check(instant(createdAt) && instant(updatedAt) && updatedAt >= createdAt, 'INVALID_ISSUE_TIME')
  check(image === 'images/' + id + '.png' && (reference === null || reference === 'references/' + id + '.png'),
    'INVALID_IMAGE_PATH')
  check(typeof note === 'string' && note.trim() && note.length <= 4000 && !note.includes('\0'), 'INVALID_NOTE')
  if (selectedId !== null) ids([selectedId], nodes)
  let hit = null
  if (issue.hit !== null) {
    const h = issue.hit
    check(record(h) && index(h.node) && text(h.mesh) && (h.face === null || index(h.face)), 'INVALID_HIT')
    ids([h.id], nodes)
    check(!nodes || nodes.get(h.id).has(h.node), 'HIT_PART_MISMATCH')
    hit = { id: h.id, node: h.node, mesh: h.mesh, local: vector(h.local), assembled: vector(h.assembled), face: h.face }
  }
  check(hit || selectedId !== null, 'MISSING_ANCHOR')
  return { id, createdAt, updatedAt, note: note.trim(), hit,
    allowedIds: ids(issue.allowedIds, nodes), selectedId, view: viewState(issue.view, nodes), image, reference }
}

export function createIssue({ note, hit = null, allowedIds = [], selectedId = null, view, previous, hasReference = false }) {
  check(typeof hasReference === 'boolean', 'INVALID_REFERENCE')
  const id = previous ? previous.id : globalThis.crypto.randomUUID()
  const updatedAt = new Date().toISOString()
  return normalizeIssue({ id, createdAt: previous ? previous.createdAt : updatedAt, updatedAt,
    note, hit, allowedIds, selectedId, view, image: 'images/' + id + '.png',
    reference: hasReference ? 'references/' + id + '.png' : null })
}

export function buildReview(model, issues) {
  const info = modelInfo(model)
  const nodes = new Map(info.parts.map(p => [p.id, new Set(p.nodes)]))
  check(Array.isArray(issues), 'INVALID_ISSUES')
  const clean = issues.map(issue => normalizeIssue(issue, nodes))
  if (!info.manifestSha256) check(clean.every(i=>!i.allowedIds.length && !i.view.detached.length && !i.view.layout),
    'MANIFEST_REQUIRED')
  check(new Set(clean.map(i => i.id)).size === clean.length, 'DUPLICATE_ISSUE')
  return { schemaVersion: 1, model: info, issues: clean }
}

export function validateReview(payload, model) {
  check(record(payload) && payload.schemaVersion === 1, 'REVIEW_VERSION')
  const source = modelInfo(payload.model), target = modelInfo(model)
  check(source.name === payload.model.name, 'MODEL_NAME_PATH')
  check(source.modelSha256 === target.modelSha256 && source.manifestSha256 === target.manifestSha256 &&
    JSON.stringify(source.parts) === JSON.stringify(target.parts), 'REVIEW_MISMATCH')
  return buildReview(target, payload.issues)
}

export function toMarkdown(review, language='zh') {
  return report(validateReview(review, review.model), language)
}
