import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { readBase, readHandoff } from '../bin/handoff.mjs'
import { exportZip } from '../src/archive.mjs'
import { recolorPocket } from '../src/demo.mjs'
import { demo } from '../src/server.mjs'

// Frozen exports from f45c05d, 77e0b86 and the original English renderer in
// e12fa41 (same review as alpha.1). Never regenerate them with the current writer.
for (const [tag, locale] of [
  ['v0.1.0-alpha.3', 'zh'],
  ['v0.2.0-alpha.1', 'zh'],
  ['report-v1-en', 'en']
]) {
  test(tag + ' handoff retains its attachments, identity, permissions and CLI exit codes', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'mr-history-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const encoded = await readFile(new URL('./fixtures/' + tag + '.zip.b64', import.meta.url), 'utf8')
    const bytes = Buffer.from(encoded, 'base64')
    const zip = join(dir, 'old.zip'),
      json = join(dir, 'review.json')
    const original = unzipSync(bytes)
    await writeFile(zip, bytes)
    await writeFile(json, original['review.json'])
    const { model } = await readBase(demo.file, demo.parts)
    const { review, images } = await readHandoff(model, zip)
    assert.deepEqual(review, JSON.parse(await readFile(json, 'utf8')))
    assert.deepEqual((await readHandoff(model, json)).review, review)
    assert.equal(images.size, 3)
    assert.deepEqual(Buffer.from(await (await exportZip(review, images, locale)).arrayBuffer()), bytes)
    if (locale === 'en') {
      const encoded = await readFile(new URL('./fixtures/v0.2.0-alpha.1.zip.b64', import.meta.url), 'utf8')
      assert.deepEqual(
        Buffer.from(await (await exportZip(review, images)).arrayBuffer()),
        Buffer.from(encoded, 'base64')
      )
    }
    const [edit, locked] = review.issues
    assert.equal(edit.hit.id, 'Ring@1')
    assert.equal(edit.selectedId, 'Optic@1')
    assert.deepEqual(edit.allowedIds, ['Glass@1'])
    assert.deepEqual(locked.allowedIds, [])
    const revised = join(dir, 'revision.glb')
    await writeFile(revised, Buffer.from(recolorPocket(await readFile(demo.file))))
    function run(status, ...args) {
      const result = spawnSync(process.execPath, ['bin/meshreview.mjs', ...args, '--parts', demo.parts], {
        encoding: 'utf8',
        timeout: 10000
      })
      assert.equal(result.status, status, result.stderr)
      return JSON.parse(result.stdout)
    }
    const summary = run(0, 'review', demo.file, '--review', zip)
    assert.equal(summary.attachmentChecks, 'sha256')
    assert.deepEqual(
      summary.issues.map((i) => i.readOnly),
      [false, true]
    )
    for (const input of [zip, json]) {
      const args = ['diff', demo.file, revised, '--review', input, '--issue']
      assert.equal(run(0, ...args, edit.id).ok, true)
      assert.deepEqual(run(2, ...args, locked.id).unexpected, ['Glass@1'])
    }
  })
}
