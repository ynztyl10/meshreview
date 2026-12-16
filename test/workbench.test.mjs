import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { demo } from '../src/server.mjs'
import { importZip } from '../src/archive.mjs'
import { parseManifest } from '../src/model.mjs'
import { failure } from '../src/errors.mjs'
import { createWorkbench } from '../web/workbench.mjs'

const bytes = await readFile(demo.file)
const manifest = parseManifest(await readFile(demo.parts, 'utf8'))
const sample = () => ({ options: { name: 'pocket.glb', sample: true, agent: 'session' }, bytes, manifest })
const nodeOnly = () => ({ options: { name: 'local.glb' }, bytes, manifest: null })
const fields = {
  note: 'Inspect lens',
  allowedIds: [],
  view: {
    position: [1, 2, 3],
    target: [0, 0, 0],
    up: [0, 1, 0],
    zoom: 1,
    offsets: {},
    detached: [],
    layout: false,
    background: 'soft',
    view: 'iso'
  }
}
const capture = () => new Blob(['screenshot'])
const part = 'Glass@1'

function setup() {
  const events = []
  const storage = {
    keyOf: (model) => model.modelSha256 + '@' + model.manifestSha256,
    read: () => undefined,
    write: () => 'rev1'
  }
  const viewer = { load() {} }
  const work = createWorkbench({
    storage,
    load: (...args) => viewer.load(...args),
    lock() {},
    render: (_, opened) => events.push(opened ? 'opened' : 'updated'),
    connect: (session) =>
      session && {
        sync: (_review, _images, revision) => events.push(['sync', revision]),
        dispose: () => events.push('dispose')
      }
  })
  return { work, events, storage, viewer }
}

test('opening locks before reading bytes and keeps the previous selection and session on failure', async () => {
  const { work, events, viewer } = setup()
  await work.open(sample)
  work.select(part)
  const original = work.current
  const read = Promise.withResolvers()
  const pending = work.open(() => read.promise)
  assert.ok(work.loading)
  assert.equal(await work.open(assert.fail), false)
  assert.equal(work.edit(null), false)
  assert.equal(work.select(null), false)
  viewer.load = () => {
    throw failure('LOAD_CANCELLED')
  }
  read.resolve(nodeOnly())
  await assert.rejects(pending, { code: 'LOAD_CANCELLED' })
  assert.equal(work.current, original)
  assert.equal(work.selected, part)
  assert.equal(work.blocked, false)
  assert.deepEqual(events, ['opened', ['sync', null]])
  viewer.load = () => {}
  await work.open(nodeOnly)
  assert.equal(work.current.sampleBytes, null)
  assert.equal(work.selected, null)
  assert.deepEqual(events.slice(2), ['dispose', 'opened'])
})

test('a cancelled or removed attachment cannot overwrite, unlock or report against another decode', async () => {
  const { work } = setup()
  await work.open(sample)
  work.select(part)
  work.edit(null)
  const old = Promise.withResolvers()
  const first = work.attach(() => old.promise)
  work.cancel()
  work.edit(null)
  const current = Promise.withResolvers()
  const second = work.attach(() => current.promise)
  old.reject(new Error('obsolete'))
  assert.equal(await first, false)
  assert.ok(work.draft.pending)
  assert.equal(await work.attach(assert.fail), false)
  assert.equal(await work.save(fields, assert.fail), false)
  work.removeReference()
  const ref = new Blob(['new'])
  await work.attach(() => ref)
  current.resolve(new Blob(['old']))
  assert.equal(await second, false)
  assert.equal(work.draft.ref, ref)
  await assert.rejects(
    work.attach(() => Promise.reject(new Error('decode'))),
    /decode/
  )
  assert.equal(work.draft.pending, false)
  assert.equal(work.draft.ref, ref)
})

test('failed capture or storage conflict preserves the draft, attachments and published revision', async () => {
  const { work, storage, events } = setup()
  await work.open(sample)
  work.select(part)
  work.edit(null)
  const ref = new Blob(['reference'])
  await work.attach(() => ref)
  storage.write = (_model, _data, expected) => {
    assert.equal(expected, null)
    return 'rev1'
  }
  await work.save(fields, capture)
  const original = work.current
  const [issue] = original.review.issues
  assert.equal(work.active, issue.id)
  work.edit(null, issue)
  assert.equal(work.draft.ref, ref)
  work.removeReference()
  const draft = work.draft
  await assert.rejects(
    work.save(fields, () => {
      throw failure('SCREENSHOT_FAILED')
    }),
    { code: 'SCREENSHOT_FAILED' }
  )
  assert.equal(work.draft, draft)
  assert.equal(work.edit(null, issue), false)
  const write = Promise.withResolvers()
  storage.write = (_model, data, expected) => {
    assert.equal(expected, 'rev1')
    assert.equal(data.images.size, 1)
    return write.promise
  }
  const pending = work.save(fields, capture)
  assert.ok(work.busy)
  assert.equal(work.cancel(), false)
  assert.equal(await work.open(assert.fail), false)
  assert.equal(await work.save(fields, assert.fail), false)
  write.reject(failure('STORAGE_CONFLICT'))
  await assert.rejects(pending, { code: 'STORAGE_CONFLICT' })
  assert.equal(work.current, original)
  assert.equal(work.draft, draft)
  assert.ok(work.warnOnLeave)
  assert.equal(original.images.get(issue.reference), ref)
  assert.deepEqual(events, ['opened', ['sync', null], 'updated', ['sync', 'rev1']])
  storage.write = () => 'rev2'
  await work.save(fields, capture)
  assert.equal(work.draft, null)
  assert.equal(work.current.images.size, 1)
  assert.equal(work.current.review.issues[0].id, issue.id)
  assert.deepEqual(events.at(-1), ['sync', 'rev2'])
})

test('an import confirmation or delete action belongs to exactly one committed snapshot', async () => {
  const { work } = setup()
  await work.open(sample)
  const read = Promise.withResolvers()
  const pending = work.prepareImport(() => read.promise)
  assert.equal(await work.prepareImport(assert.fail), null)
  assert.equal(await work.open(assert.fail), false)
  read.resolve({ review: work.current.review, images: work.current.images })
  const { base: empty, data } = await pending
  assert.equal(work.busy, false)
  work.select(part)
  work.edit(null)
  assert.equal(await work.replace(empty, data), false)
  await work.save(fields, capture)
  const saved = work.current
  const [issue] = saved.review.issues
  assert.equal(await work.replace(empty, data), false)
  assert.equal(await work.replace(saved, data), true)
  assert.equal(work.active, null)
  assert.equal(work.edit(null, issue), false)
  assert.equal(await work.remove(issue), false)
  assert.equal(work.current.images.size, 0)
  assert.equal(work.current.review.issues.length, 0)
})

test('page-local reviews survive a switch, stay bound to their manifest and clear after the last deletion', async () => {
  const { work, storage, events } = setup()
  storage.read = () => {
    throw new Error('unavailable')
  }
  storage.write = assert.fail
  await work.open(sample)
  assert.deepEqual(events.at(-1), ['sync', undefined])
  work.select(part)
  work.edit(null)
  await work.attach(() => new Blob(['reference']))
  await work.save(fields, capture)
  storage.read = () => undefined
  await work.open(nodeOnly)
  assert.equal(work.current.review.issues.length, 0)
  assert.equal(work.current.revision, null)
  assert.ok(work.warnOnLeave)
  assert.ok(work.hasTemporary)
  await work.open(sample)
  assert.equal(work.current.images.size, 2)
  const [issue] = work.current.review.issues
  work.select(part, issue.id)
  assert.ok(await work.remove(issue))
  assert.equal(work.active, null)
  assert.equal(work.current.images.size, 0)
  assert.equal(work.warnOnLeave, false)
  await work.open(sample)
  assert.equal(work.current.revision, null)
})

test('records without revision still check for concurrent writes and invalid records never replace a session', async () => {
  const { work, storage } = setup()
  await work.open(sample)
  const { review, images } = work.current
  storage.read = () => ({ review, images })
  await work.open(sample)
  assert.equal(work.current.revision, null)
  const original = work.current
  storage.read = () => ({ review: { ...review, schemaVersion: 2 }, images })
  await assert.rejects(work.open(sample), { code: 'REVIEW_VERSION' })
  assert.equal(work.current, original)
  assert.equal(work.busy, false)
})

for (const tag of ['v0.1.0-alpha.3', 'v0.2.0-alpha.1']) {
  test(tag + ' edits preserve the original selection separately from the surface hit', async () => {
    const { work, storage } = setup()
    await work.open(sample)
    const encoded = await readFile(new URL('./fixtures/' + tag + '.zip.b64', import.meta.url), 'utf8')
    const data = await importZip(new Blob([Buffer.from(encoded, 'base64')]), work.current.model)
    storage.read = () => ({ ...data, revision: 'legacy' })
    await work.open(sample)
    const [previous, locked] = work.current.review.issues
    assert.notEqual(previous.hit.id, previous.selectedId)
    assert.ok(work.edit(previous.hit, previous))
    assert.equal(work.selected, previous.hit.id)
    storage.write = (_model, _data, expected) => {
      assert.equal(expected, 'legacy')
      return 'edited'
    }
    await work.save({ ...previous, note: 'Updated note' }, capture)
    const [updated, other] = work.current.review.issues
    assert.deepEqual(updated, { ...previous, note: 'Updated note', updatedAt: updated.updatedAt })
    assert.deepEqual(other, locked)
    assert.equal(work.current.images.get(previous.reference), data.images.get(previous.reference))
    assert.equal(work.current.images.size, 3)
  })
}
