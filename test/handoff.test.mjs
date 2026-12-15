import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readBase, readHandoff, reviewCommand, diffCommand } from '../bin/handoff.mjs'
import { exportZip } from '../src/archive.mjs'
import { recolorPocket } from '../src/demo.mjs'
import { buildReview, createIssue } from '../src/review.mjs'
import { demo } from '../src/server.mjs'

const { file, parts } = demo
const { model, manifest } = await readBase(file, parts)
const view = {
  position: [1, 0, 0], target: [0, 0, 0], up: [0, 1, 0], zoom: 1,
  offsets: {}, detached: [], layout: false, background: 'soft', view: 'iso'
}
const hit = { id: 'Ring@1', node: 7, mesh: '7/0', face: 0, local: [0, 0, 0], assembled: [1, 0, 0] }
const edit = createIssue({ view, hit, note: '仅改镜片', selectedId: 'Optic@1', allowedIds: ['Glass@1'], hasReference: true })
const locked = createIssue({ view, note: '看看镜片', selectedId: 'Glass@1' })
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'meshreview-handoff-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const zip = join(dir, 'handoff.ZIP'), json = join(dir, 'review.json')
  const payload = buildReview(model, [edit, locked])
  const images = new Map([edit.image, edit.reference, locked.image].map(path => [path, new Blob([png])]))
  const archive = await exportZip(payload, images)
  await writeFile(zip, new Uint8Array(await archive.arrayBuffer()))
  await writeFile(json, JSON.stringify(payload))
  return { dir, zip, json, out: join(dir, 'pictures') }
}

test('ZIP inspection keeps selection, hit, permission and read-only state distinct without writing', async t => {
  const { dir, zip } = await fixture(t)
  const result = await reviewCommand([file], { parts, review: zip })
  assert.equal(result.ok, true)
  assert.equal(result.attachmentChecks, 'sha256')
  assert.deepEqual(result.model, buildReview(model, []).model)
  assert.deepEqual(result.issues, [{ ...edit, readOnly: false }, { ...locked, readOnly: true }])
  assert.deepEqual(result.extracted, [])
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
  assert.deepEqual((await readdir(dir)).sort(), ['handoff.ZIP', 'review.json'])
})

test('extracts only the chosen screenshot and reference, never reuses an output directory', async t => {
  const { zip, out } = await fixture(t)
  const options = { parts, review: zip, out, issue: edit.id }
  const result = await reviewCommand([file], options)
  assert.deepEqual(result.issues.map(i => i.id), [edit.id])
  assert.deepEqual(result.extracted, [edit.image, edit.reference])
  assert.deepEqual((await readdir(out)).sort(), ['images', 'references'])
  assert.deepEqual(await readdir(join(out, 'images')), [edit.id + '.png'])
  for (const path of result.extracted) assert.deepEqual(await readFile(join(out, path)), png)
  await assert.rejects(reviewCommand([file], { ...options, issue: locked.id }), { code: 'EEXIST' })
  assert.deepEqual(await readdir(join(out, 'images')), [edit.id + '.png'])
})

test('JSON checks the model and metadata only and cannot extract files', async t => {
  const { json, out } = await fixture(t)
  const data = await readHandoff(model, json)
  assert.equal(data.attachmentChecks, 'unavailable')
  assert.equal(data.images.size, 0)
  const options = { parts, review: json, issue: locked.id }
  assert.equal((await reviewCommand([file], options)).issues[0].readOnly, true)
  await assert.rejects(reviewCommand([file], { ...options, out }), { code: 'EXTRACTION_REQUIRES_ZIP' })
  await assert.rejects(reviewCommand([file], { review: json }), { code: 'REVIEW_MISMATCH' })
  await writeFile(json, JSON.stringify({ ...data.review, issues: [edit, { ...locked, image: '../image.png' }] }))
  await assert.rejects(reviewCommand([file], { parts, review: json, issue: edit.id }), { code: 'INVALID_IMAGE_PATH' })
  await assert.rejects(readdir(out), { code: 'ENOENT' })
})

test('loose JSON follows the ZIP document size and issue limits', async t => {
  const { json } = await fixture(t)
  await writeFile(json, JSON.stringify({ issues: Array(201).fill(null) }))
  await assert.rejects(readHandoff(model, json), { code: 'ISSUE_LIMIT' })
  await writeFile(json, Buffer.alloc(8 * 1024 ** 2 + 1))
  await assert.rejects(readHandoff(model, json), { code: 'REVIEW_TOO_LARGE' })
})

test('rejects wrong IDs, mismatched source and corruption of even an unselected image before extraction', async t => {
  const { zip, out } = await fixture(t)
  const options = { parts, review: zip, out, issue: edit.id }
  await assert.rejects(reviewCommand([file], { ...options, issue: crypto.randomUUID() }), { code: 'ISSUE_NOT_IN_HANDOFF' })
  await assert.rejects(readHandoff({ ...model, modelSha256: '0'.repeat(64) }, zip), { code: 'REVIEW_MISMATCH' })
  const bytes = await readFile(zip)
  bytes[bytes.lastIndexOf(png)] ^= 1
  await writeFile(zip, bytes)
  await assert.rejects(reviewCommand([file], options), { code: 'ZIP_CRC' })
  await assert.rejects(diffCommand([file, file], options), { code: 'ZIP_CRC' })
  await assert.rejects(readdir(out), { code: 'ENOENT' })
})

test('diff defaults to locked and uses exactly one issue from either format', async t => {
  const { dir, zip, json } = await fixture(t)
  const revision = join(dir, 'revision.glb')
  const pair = [file, revision]
  await writeFile(revision, new Uint8Array(recolorPocket(await readFile(file))))
  for (const options of [{}, { parts }]) assert.deepEqual((await diffCommand(pair, options)).unexpected, ['Glass@1'])
  await assert.rejects(diffCommand(pair, { parts, issue: edit.id }), { code: 'ISSUE_REQUIRES_REVIEW' })
  for (const review of [zip, json]) {
    await assert.rejects(diffCommand(pair, { parts, review }), { code: 'ISSUE_SELECTION_REQUIRED' })
    await assert.rejects(diffCommand(pair, { parts, review, issue: '1' }), { code: 'ISSUE_NOT_IN_HANDOFF' })
    assert.deepEqual(await diffCommand(pair, { parts, review, issue: edit.id }), {
      ok: true, changed: [{ id: 'Glass@1', fields: ['material'] }], unexpected: [], uncertain: []
    })
    assert.deepEqual((await diffCommand(pair, { parts, review, issue: locked.id })).unexpected, ['Glass@1'])
  }
  await writeFile(revision, new Uint8Array(recolorPocket(await readFile(file), true)))
  assert.deepEqual((await diffCommand(pair, { parts, review: zip, issue: edit.id })).unexpected, ['Ring@1'])
})

test('diff applies the manifest digest to the original only and forbids authorization in node mode', async t => {
  const { dir, json } = await fixture(t)
  const pinned = join(dir, 'pinned.json'), revision = join(dir, 'revision.glb')
  await writeFile(pinned, JSON.stringify({ ...manifest, modelSha256: model.modelSha256 }))
  await writeFile(revision, new Uint8Array(recolorPocket(await readFile(file))))
  const original = await readBase(file, pinned)
  assert.equal(original.model.name, 'pocket.glb')
  await writeFile(json, JSON.stringify(buildReview(original.model, [edit])))
  assert.equal((await diffCommand([file, revision], { parts: pinned, review: json })).ok, true)
  await assert.rejects(diffCommand([revision, file], { parts: pinned, review: json }), { code: 'MANIFEST_DIGEST' })
  const nodes = await readBase(file)
  assert.equal(nodes.manifest, null)
  const payload = buildReview(nodes.model, [locked])
  await writeFile(json, JSON.stringify(payload))
  assert.deepEqual((await diffCommand([file, revision], { review: json })).unexpected, ['Glass@1'])
  await writeFile(json, JSON.stringify({ ...payload, issues: [edit] }))
  await assert.rejects(diffCommand([file, revision], { review: json }), { code: 'MANIFEST_REQUIRED' })
})
