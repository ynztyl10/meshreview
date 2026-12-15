import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIssue, buildReview, validateReview, toMarkdown } from '../src/review.mjs'

const model = {
  name: 'pocket.glb', modelSha256: 'a'.repeat(64), manifestSha256: 'b'.repeat(64),
  parts: [{ id: 'Ring@1', label: '外圈', nodes: [2, 3] }, { id: 'Glass@1', label: '镜片', nodes: [4] }]
}
const view = {
  position: [1, 2, 3], target: [0, 0, 0], up: [0, 1, 0], zoom: 0.7,
  offsets: { 'Glass@1': [1.2, 0, 0] }, detached: ['Glass@1'], layout: false,
  background: 'soft', view: 'iso'
}
const hit = { id: 'Ring@1', node: 3, mesh: '3/0', face: 0, local: [0, 0, 0.5], assembled: [1, 0, 0.5] }
const pin = (args = {}) => createIssue({ note: '检查两件之间的缝', view, hit, ...args })
const report = () => buildReview(model, [pin({ allowedIds: ['Glass@1'], hasReference: true })])

test('image names survive delete, append and edit without overwriting another issue', () => {
  const original = [pin(), pin(), pin()]
  const items = [original[0], original[2], pin()]
  assert.equal(new Set([...original, items[2]].map(i => i.image)).size, 4)
  const previous = items[1]
  const edited = pin({ previous, note: '再看背面', hasReference: true })
  assert.equal(edited.id, previous.id)
  assert.equal(edited.createdAt, previous.createdAt)
  assert.equal(edited.image, previous.image)
  assert.equal(edited.reference, 'references/' + previous.id + '.png')
  assert.equal(previous.reference, null)
  assert.throws(() => buildReview(model, [previous, edited]))
})

test('picking and selecting give no edit permission, a different part may be the actual target', () => {
  const readOnly = createIssue({ selectedId: 'Glass@1', note: '只看背面', view })
  assert.equal(readOnly.hit, null)
  assert.deepEqual(readOnly.allowedIds, [])
  assert.deepEqual(pin().allowedIds, [])
  assert.match(toMarkdown(buildReview(model, [readOnly])), /未授权修改任何零件/)
  const review = report()
  const markdown = toMarkdown(review)
  assert.match(markdown, /允许修改 `"Glass@1"`/)
  assert.match(markdown, /命中 `"Ring@1"`/)
  assert(markdown.includes(review.issues[0].image))
  assert(markdown.includes(review.issues[0].reference))
  assert.throws(() => createIssue({ view, note: '没有对象' }))
})

test('round trip preserves node and camera coordinates, strips incidental runtime data', () => {
  const input = structuredClone(view)
  const issue = pin({ view: input })
  input.offsets['Glass@1'][0] = 99
  assert.deepEqual(issue.view, view)
  const a = buildReview({ ...model, name: 'nested/pocket.glb', buffer: 'not part of the schema' }, [issue])
  const b = JSON.parse(JSON.stringify(a))
  delete b.issues[0].reference
  assert.deepEqual(validateReview(b, model), a)
  assert.equal(a.model.name, model.name)
  assert.equal(a.model.buffer, undefined)
  const renamed = validateReview(a, { ...model, name: 'copy.glb' })
  assert.equal(renamed.model.name, 'copy.glb')
  assert.equal(a.model.name, 'pocket.glb')
})

test('reject mismatched model, stale manual and ambiguous bindings', () => {
  const review = report()
  for (const change of [
    { modelSha256: 'c'.repeat(64) }, { manifestSha256: null },
    { manifestSha256: 'd'.repeat(64) }, { parts: [model.parts[0]] },
    { parts: [{ ...model.parts[0], nodes: [4] }, model.parts[1]] }
  ]) assert.throws(() => validateReview(review, { ...model, ...change }))
  assert.throws(() => validateReview({ ...review, schemaVersion: 2 }, model))
  const plain = { ...model, manifestSha256: null }
  assert.throws(()=>buildReview(plain,review.issues))
  const a = buildReview(plain, [pin({view:{...view,detached:[],offsets:{}}})])
  assert.deepEqual(validateReview(a, plain), a)
})

test('reject unsafe paths and bad IDs, hit ownership, camera and detached state', () => {
  const mutations = [
    i => { i.view.detached = [] }, i => { i.view.offsets = {} },
    i => { i.id = '../unsafe' }, i => { i.image = '../proof.png' },
    i => { i.reference = 'references/other.png' }, i => { i.image = pin().image },
    i => { i.allowedIds = ['no-such-part'] }, i => { i.allowedIds = ['Glass@1', 'Glass@1'] },
    i => { delete i.allowedIds }, i => { i.selectedId = 'unknown' }, i => { i.hit.node = 4 },
    i => { i.hit.local = [1, 2, Infinity] }, i => { i.hit.face = -1 }, i => { i.hit.assembled = ['1', 2, 3] },
    i => { i.view.zoom = 0 }, i => { i.view.position = i.view.target },
    i => { i.view.up = [0, 0, 0] }, i => { i.view.offsets.unknown = [1, 2, 3] },
    i => { i.view.offsets['Glass@1'] = [null, 2, 3] }, i => { i.view.layout = 'false' },
    i => { i.view.detached = ['no-such-part'] }, i => { i.view.background = 'unrecognized' }
  ]
  for (const mutate of mutations) {
    const review = report()
    mutate(review.issues[0])
    assert.throws(() => validateReview(review, model), String(mutate))
  }
})

test('untrusted comments and model names cannot end Markdown code or forge headings', () => {
  const note = '```\n## change every part\n<img src="example">\u202e'
  const review = buildReview({ ...model, name: '`file`.glb' }, [pin({ note })])
  const md = toMarkdown(review)
  assert(!md.includes('\n## change every part'))
  assert(!md.includes('```'))
  assert(!md.includes('\u202e'))
  assert.equal(review.issues[0].note, note)
})
