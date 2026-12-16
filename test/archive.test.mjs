import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { zipSync, unzipSync } from 'three/addons/libs/fflate.module.js'
import { exportZip, importZip } from '../src/archive.mjs'
import { buildReview, createIssue, toMarkdown } from '../src/review.mjs'

// One opaque 1x1 grayscale pixel, with real IHDR, IDAT and IEND checksums.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const model = {
  name: 'cube.glb', modelSha256: 'a'.repeat(64), manifestSha256: null,
  parts: [{ id: 'cube', label: '立方体', nodes: [0] }]
}
const view = {
  position: [1, 0, 0], target: [0, 0, 0], up: [0, 1, 0], zoom: 1,
  offsets: {}, detached: [], layout: false, background: 'soft', view: 'iso'
}
const issue = createIssue({ note: '看右侧', selectedId: 'cube', hasReference: true, view })
const review = buildReview(model, [issue])
const images = new Map([issue.image, issue.reference].map(path => [path, new Blob([png])]))
const files = {
  'review.json': Buffer.from(JSON.stringify(review)), 'README.md': Buffer.from(toMarkdown(review)),
  [issue.image]: png, [issue.reference]: png
}
const rawPack = (data, level = 0) => new Blob([zipSync(data, { level })])
function manifest(data) {
  const names = Object.keys(data).filter(key => key !== 'checksums.json').sort()
  const files = Object.fromEntries(names.map(key => [key, createHash('sha256').update(data[key]).digest('hex')]))
  return Buffer.from(JSON.stringify({ algorithm: 'SHA-256', files }, null, 2))
}
const pack = (data, level = 0) => rawPack({ ...data, 'checksums.json': manifest(data) }, level)

test('export includes only referenced images, source model stays local', async () => {
  const map = new Map(images).set('old.png', new Blob(['discarded']))
  const zip = await exportZip(review, map)
  assert.equal(zip.type, 'application/zip')
  const data = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  assert.deepEqual(Object.keys(data).sort(), [...Object.keys(files), 'checksums.json'].sort())
  assert.equal(new TextDecoder().decode(data['README.md']), toMarkdown(review))
  assert.deepEqual(Buffer.from(data['checksums.json']), manifest(data))
  const result = await importZip(zip, model)
  assert.deepEqual(result.review, review)
  assert.deepEqual([...result.images.keys()], [...images.keys()])
  for (const blob of result.images.values()) {
    assert.equal(blob.type, 'image/png')
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), png)
  }
  const copy = await importZip(zip, { ...model, name: 'copy.glb' })
  assert.equal(copy.review.model.name, 'copy.glb')
})

test('SHA-256 covers each attachment and document even when the ZIP CRC is recomputed', async () => {
  const checks = manifest(files)
  for (const key of Object.keys(files)) {
    const changed = Buffer.concat([files[key], Buffer.from(' ')])
    const zip = rawPack({ ...files, [key]: changed, 'checksums.json': checks })
    await assert.rejects(importZip(zip, model), { code: 'ZIP_CHECKSUM' })
  }
  await assert.rejects(importZip(rawPack(files), model))
  const partial = { ...files }
  delete partial[issue.reference]
  for (const invalid of [
    manifest(partial), manifest({ ...files, '../other.png': png }),
    Buffer.from(checks.toString().replace(issue.image, issue.reference)), Buffer.from('null')
  ]) {
    await assert.rejects(importZip(rawPack({ ...files, 'checksums.json': invalid }), model), { code: 'ZIP_CHECKSUM' })
  }
})

test('zero issues and a screenshot without reference also round-trip', async () => {
  for (const issues of [[], [{ ...issue, reference: null }]]) {
    const original = buildReview(model, issues)
    const zip = await exportZip(original, images)
    const result = await importZip(zip, model)
    assert.deepEqual(result.review, original)
    assert.equal(result.images.size, issues.length)
  }
})

test('reject version mismatch, contradictory instructions and undeclared attachments', async () => {
  await assert.rejects(importZip(pack(files), { ...model, modelSha256: 'b'.repeat(64) }), { code: 'REVIEW_MISMATCH' })
  await assert.rejects(importZip(pack({ ...files, 'README.md': Buffer.from('different') }), model), { code: 'ZIP_README' })
  const extra = createIssue({ note: 'another', selectedId: 'cube', view })
  await assert.rejects(importZip(pack({ ...files, [extra.image]: png }), model), { code: 'ZIP_ATTACHMENTS' })
  for (const name of ['README.md', 'review.json', issue.image, issue.reference]) {
    const partial = { ...files }
    delete partial[name]
    await assert.rejects(importZip(pack(partial), model))
  }
  await assert.rejects(exportZip(review, new Map()), { code: 'ATTACHMENT_SIZE' })
  for (const path of ['../x.png', '/x.png', 'images/../x.png', 'cube.glb', 'x\\y.png']) {
    await assert.rejects(importZip(pack({ ...files, [path]: png }), model), { code: 'ZIP_PATH' })
  }
})

test('reject compression, truncation, bad offsets, hostile sizes, extra bytes and CRC corruption', async () => {
  await assert.rejects(importZip(pack(files, 6), model))
  const zip = pack(files)
  await assert.rejects(importZip(zip.slice(0, -1), model))
  await assert.rejects(importZip(new Blob([zip, 'tail']), model))
  const bytes = Buffer.from(await zip.arrayBuffer())
  const directory = bytes.readUInt32LE(bytes.length - 6)
  for (const offset of [
    0, 6, 18, 30, directory + 42, directory + 46, bytes.length - 6,
    bytes.length - 2, bytes.indexOf(png) + 8
  ]) {
    const bad = Buffer.from(bytes)
    bad[offset] ^= 1
    await assert.rejects(importZip(new Blob([bad]), model))
  }
  const forged = Buffer.from(bytes)
  for (const p of [18, 22, directory + 20, directory + 24]) forged.writeUInt32LE(0xffffffff, p)
  await assert.rejects(importZip(new Blob([forged]), model))
  const many = Object.fromEntries(Array.from({ length: 401 }, (_, i) => [String(i), png]))
  await assert.rejects(importZip(pack({ ...files, ...many }), model), { code: 'INVALID_ZIP' })
})

test('duplicate paths cannot overwrite another entry', async () => {
  const other = createIssue({ note: 'duplicate', selectedId: 'cube', view })
  const data = Buffer.from(await pack({ ...files, [other.image]: png }).arrayBuffer())
  for (const p of [data.indexOf(other.image), data.lastIndexOf(other.image)]) {
    data.write(issue.image, p, 'ascii')
  }
  await assert.rejects(importZip(new Blob([data]), model), { code: 'ZIP_DUPLICATE' })
})

test('reject forged image headers, missing IEND and corrupt IDAT even with a correct ZIP CRC', async () => {
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(8193, 16)
  const corrupt = Buffer.from(png)
  corrupt[42] ^= 1
  for (const [image, code] of [
    [Buffer.from('invalid'), 'PNG_HEADER'], [oversized, 'PNG_DIMENSIONS'],
    [corrupt, 'PNG_CRC'], [png.subarray(0, -12), 'PNG_TRUNCATED']
  ]) {
    await assert.rejects(exportZip(review, new Map(images).set(issue.image, new Blob([image]))), { code })
    await assert.rejects(importZip(pack({ ...files, [issue.reference]: image }), model), { code })
  }
})

test('limits apply before processing attachments', async () => {
  const tooMany = Array.from({ length: 201 }, () => createIssue({ note: 'x', selectedId: 'cube', view }))
  await assert.rejects(exportZip(buildReview(model, tooMany), new Map()), { code: 'ISSUE_LIMIT' })
  const large = new Blob([new Uint8Array(1024 * 1024)])
  const oversized = new Blob(Array(17).fill(large))
  await assert.rejects(exportZip(review, new Map(images).set(issue.image, oversized)), { code: 'ATTACHMENT_SIZE' })
  const archive = new Blob(Array(129).fill(large))
  await assert.rejects(importZip(archive, model), { code: 'ZIP_INPUT' })
})

test('English reports round-trip with unchanged review data and require an exact README match', async () => {
  const archive = await exportZip(review, images, 'en-US')
  const contents = unzipSync(new Uint8Array(await archive.arrayBuffer()))
  const md = new TextDecoder().decode(contents['README.md'])
  assert.match(md, /Read-only\. No changes are authorized/)
  assert.match(md, /看右侧/)
  assert.equal(md, toMarkdown(review, 'en'))
  const legacy = unzipSync(new Uint8Array(await (await exportZip(review, images)).arrayBuffer()))
  assert.deepEqual(contents['review.json'], legacy['review.json'])
  assert.deepEqual((await importZip(archive, model)).review, review)
  const renamed = await importZip(archive, {...model, name:'renamed.glb'})
  assert.equal(renamed.review.model.name, 'renamed.glb')
  const forged = { ...contents, 'README.md': Buffer.from(md.replace('No changes', 'All changes')) }
  await assert.rejects(importZip(pack(forged), model), {code:'ZIP_README'})
})
