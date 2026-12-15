import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { diagnostic } from '../bin/diagnostics.mjs'
import { errorSchema } from '../src/error-schema.mjs'
import { en } from '../src/en.mjs'
import { zh } from '../src/zh.mjs'
import { errorPayload, failure, fromResponse, MeshReviewError } from '../src/errors.mjs'
import { inspectModel, parseManifest } from '../src/model.mjs'
import { inspectRevision } from '../src/revision.mjs'
import { demo } from '../src/server.mjs'
import { recolorPocket } from '../src/demo.mjs'

test('catalogs use identical codes and positional parameters', () => {
  assert.deepEqual(Object.keys(errorSchema).sort(), Object.keys(en).sort())
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  const fields = (text) => [...new Set([...text.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])))].sort()
  for (const [code, message] of Object.entries(en)) {
    assert.match(code, /^[A-Z][A-Z0-9_]+$/)
    assert.doesNotMatch(message, /\p{Script=Han}/u)
    assert.ok(message.trim() && zh[code].trim(), code)
    assert.deepEqual(fields(message), fields(zh[code]), code)
    const types = errorSchema[code]
    assert.deepEqual(
      fields(message),
      types.map((_, i) => i),
      code
    )
    const args = types.map((type, i) => (type === 'number' ? i : 'example'))
    const received = fromResponse(errorPayload(failure(code, ...args)), 'UNEXPECTED')
    assert.equal(received.code, code)
    assert.deepEqual(received.args, args)
  }
})

test('remote diagnostics are localized again from the code and plain arguments', () => {
  const error = failure('ARGUMENT_RANGE', '$&{1}', 100, 30000)
  assert.ok(error instanceof MeshReviewError)
  const payload = errorPayload(error)
  assert.equal(payload.error, '$&{1} 需要为 100 至 30000 的整数')
  const received = fromResponse({ ...payload, error: 'ignored' }, 'CONNECTION_LOST')
  assert.equal(errorPayload(received, 'en').error, '$&{1} must be an integer from 100 to 30000.')
  for (const value of [
    null,
    {},
    { code: 'constructor' },
    { code: 'MISSING_ARGUMENT' },
    { code: 'UNKNOWN_TOOL', args: ['extra'] },
    { code: 'UNKNOWN_TOOL', args: [{}] }
  ]) {
    assert.equal(fromResponse(value, 'CONNECTION_LOST').code, 'CONNECTION_LOST')
  }
})

test('unknown exceptions and system failures do not leak local paths', () => {
  const error = new Error('/private/model.glb')
  assert.equal(diagnostic(error).code, 'UNEXPECTED')
  const payload = diagnostic(Object.assign(error, { code: 'ENOENT', syscall: 'open', path: error.message }))
  assert.equal(payload.code, 'SYSTEM_ERROR')
  assert.deepEqual(payload.args, ['open', 'ENOENT'])
  assert.doesNotMatch(JSON.stringify(payload), /private/)
})

test('CLI language changes text without changing the failure contract', () => {
  for (const [lang, message] of [
    ['zh', zh.INVALID_PORT],
    ['en', en.INVALID_PORT]
  ]) {
    const result = spawnSync(process.execPath, ['bin/meshreview.mjs', 'start', '--port', 'bad'], {
      encoding: 'utf8',
      env: { ...process.env, MESHREVIEW_LANG: lang }
    })
    assert.equal(result.status, 1)
    assert.deepEqual(JSON.parse(result.stderr), { ok: false, code: 'INVALID_PORT', error: message })
  }
})

test('provided manifests must contain a JSON object', () => {
  assert.throws(() => parseManifest('{'), { code: 'MANIFEST_JSON' })
  assert.throws(() => parseManifest('null'), { code: 'INVALID_MANIFEST' })
  assert.deepEqual(parseManifest('\uFEFF{"parts":[]}'), { parts: [] })
})

test('the revision inherits bindings without changing the pinned base or permission scope', async () => {
  const bytes = await readFile(demo.file)
  const manifest = parseManifest(await readFile(demo.parts, 'utf8'))
  const { modelSha256 } = await inspectModel(bytes)
  const pinned = Object.freeze({ ...manifest, modelSha256 })
  const base = await inspectModel(bytes, pinned)
  const changed = recolorPocket(bytes)
  const { diff, after } = await inspectRevision(base, pinned, changed, ['Glass@1'])
  assert.ok(diff.ok)
  assert.notEqual(after.modelSha256, modelSha256)
  assert.deepEqual((await inspectRevision(base, pinned, changed, [])).diff.unexpected, ['Glass@1'])
  await assert.rejects(inspectModel(changed, pinned), { code: 'MANIFEST_DIGEST' })
})

test('invalid diagnostic parameters never reach the wire or get stringified', () => {
  for (const args of [[{}], [null], [1], ['x', 'y'], []]) {
    const error = failure('GLB_EXTENSION', ...args)
    assert.deepEqual(errorPayload(error), { code: 'UNEXPECTED', error: zh.UNEXPECTED })
    assert.equal(fromResponse({ code: 'GLB_EXTENSION', args }, 'START_FAILED').code, 'START_FAILED')
  }
  assert.equal(failure('MANIFEST_MISSING', Infinity).code, 'UNEXPECTED')
  const long = failure('GLB_EXTENSION', 'a'.repeat(5000))
  const payload = errorPayload(long)
  assert.ok(payload.args[0].length <= 256)
  assert.equal(fromResponse(payload, 'START_FAILED').code, 'GLB_EXTENSION')
  const changed = failure('GLB_EXTENSION', 'x')
  changed.args = [{ name: 'not public' }]
  assert.deepEqual(errorPayload(changed), { code: 'UNEXPECTED', error: zh.UNEXPECTED })
})

test('input errors identify the file role without exposing paths across CLI and IPC', () => {
  const absent = demo.file + '.missing'
  for (const [role, ...args] of [
    ['baseModel', 'diff', absent, demo.file],
    ['revisionModel', 'diff', demo.file, absent],
    ['manifest', 'diff', demo.file, demo.file, '--parts', absent],
    ['review', 'review', demo.file, '--review', absent + '.zip'],
    ['review', 'review', demo.file, '--review', absent + '.json'],
    ['baseModel', 'start', absent],
    ['manifest', 'mcp', demo.file, '--parts', absent]
  ]) {
    const r = spawnSync(process.execPath, ['bin/meshreview.mjs', ...args], {
      encoding: 'utf8',
      timeout: 10000
    })
    assert.equal(r.status, 1, r.stderr)
    const message = JSON.parse(r.stderr)
    assert.equal(message.code, 'INPUT_READ_FAILED')
    assert.equal(message.args[0], role)
    assert.equal(message.args[2], 'ENOENT')
    assert.ok(!r.stderr.includes(absent))
  }
})
