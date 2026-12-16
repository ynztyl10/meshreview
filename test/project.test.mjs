import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createReviewSession } from '../bin/bridge.mjs'
import { readSource, readHandoff } from '../bin/handoff.mjs'
import { openProject } from '../bin/project-store.mjs'
import { demo } from '../src/server.mjs'
import { exportZip, importZip } from '../src/archive.mjs'
import { buildReview } from '../src/review.mjs'
import { createDocuments } from '../web/documents.mjs'

const source = await readSource(demo.file, demo.parts)
const { model } = source
const empty = Buffer.from(await (await exportZip(buildReview(model, []), new Map())).arrayBuffer())
const fixture = async (tag) =>
  Buffer.from(await readFile(new URL('./fixtures/' + tag + '.zip.b64', import.meta.url), 'utf8'), 'base64')
const legacy = await fixture('v0.1.0-alpha.3')
const english = await fixture('report-v1-en')
const header = 'x-meshreview-revision'
const token = 'x-meshreview-token'

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'mr-project-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return join(root, '相机 review')
}

async function connect(url) {
  const { project, agent } = await (await fetch(url + 'boot.json')).json()
  const endpoint = url + 'project/review'
  const headers = { [token]: project.token, Origin: new URL(url).origin }
  const get = () => fetch(endpoint, { headers })
  const post = (body, expected, path = 'project/review', extra = {}) =>
    fetch(url + path, {
      method: 'POST',
      body,
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        ...(expected ? { [header]: expected } : {}),
        ...extra
      }
    })
  return { endpoint, agent, headers, get, post }
}

test('independent foreground and MCP servers race on the first write and reject stale deletes', async (t) => {
  const project = await directory(t)
  const file = project + '.glb'
  await copyFile(demo.file, file)
  const child = spawn(process.execPath, [
    'bin/meshreview.mjs',
    file,
    '--parts',
    demo.parts,
    '--port',
    '0',
    '--project',
    project
  ])
  const exit = once(child, 'exit')
  t.after(() => {
    child.kill()
    return exit
  })
  const [line] = await Promise.race([once(child.stdout, 'data'), exit])
  const local = await connect(String(line).trim().split(/\s+/).at(-1))
  await writeFile(file, 'changed on disk')
  assert.deepEqual(
    Buffer.from(await (await fetch(new URL('/model.glb', local.endpoint))).arrayBuffer()),
    source.modelBytes
  )
  const session = await createReviewSession({ project })
  t.after(session.close)
  const remote = await connect(session.url)
  assert.equal((await local.get()).status, 204)
  const results = await Promise.all([local.post(legacy, 'none'), remote.post(english, 'none')])
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 409])
  const winner = results[0].ok ? legacy : english
  const saved = await remote.get()
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()), winner)
  const rev = saved.headers.get(header)
  const deletion = await remote.post(empty, rev)
  assert.equal(deletion.status, 204)
  assert.notEqual(deletion.headers.get(header), rev)
  assert.equal((await local.post(legacy, rev)).status, 409)
  assert.equal((await local.post(legacy, 'none')).status, 409)
  assert.equal((await (await openProject(project, model)).read()).review.issues.length, 0)
  assert.equal((await session.call('list_issues')).data.submission, null)
})

test('strict project and Agent endpoints with independent capabilities, stale sends and withdrawal', async (t) => {
  const project = await directory(t)
  const session = await createReviewSession({ project })
  t.after(session.close)
  const { endpoint, agent, headers, get, post } = await connect(session.url)
  assert.notEqual(agent.token, headers[token])
  assert.equal((await fetch(endpoint)).status, 403)
  assert.equal((await fetch(endpoint, { headers: { [token]: agent.token } })).status, 403)
  assert.equal((await fetch(session.url + 'agent/state', { headers })).status, 403)
  assert.equal((await fetch(endpoint + '?path=other', { headers })).status, 404)
  assert.equal((await fetch(endpoint, { headers, method: 'DELETE' })).status, 405)
  assert.equal((await post(empty, 'none', undefined, { Origin: 'https://example.org' })).status, 403)
  assert.equal((await post(empty, 'none', undefined, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await post(legacy)).status, 409)
  assert.equal((await post(Buffer.from('bad'), 'none')).status, 400)
  assert.equal((await get()).status, 204)
  const rev = (await post(legacy, 'none')).headers.get(header)
  const send = (bytes, expected, cursor = '0') =>
    post(bytes, expected, 'agent/issues', { [token]: agent.token, 'x-meshreview-cursor': cursor })
  const { review, images } = await importZip(new Blob([legacy]), model)
  review.issues[0].note = 'uncommitted change'
  const altered = await exportZip(review, images)
  for (const response of [await send(legacy), await send(altered, rev)]) {
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'STALE_REVIEW')
  }
  const next = (await post(legacy, rev)).headers.get(header)
  assert.notEqual(next, rev)
  assert.equal((await send(legacy, rev)).status, 409)
  assert.equal((await session.call('list_issues')).data.submission, null)
  const check = await fetch(endpoint, { headers, method: 'HEAD' })
  assert.equal(check.headers.get(header), next)
  assert.equal(await check.text(), '')
  assert.equal((await send(legacy, next)).status, 200)
  assert.equal((await session.call('list_issues')).data.issues.length, 2)
  assert.equal((await send(empty, undefined, '1')).status, 200)
  assert.deepEqual((await session.call('list_issues')).data.issues, [])
  assert.deepEqual(Buffer.from(await (await get()).arrayBuffer()), legacy)
  assert.equal(JSON.stringify((await session.call('open_workbench')).data).includes(project), false)
})

test('legacy handoffs reopen with unchanged images, permissions and selection, including after a crash', async (t) => {
  const project = await directory(t)
  const dir = join(project, '.meshreview')
  let revision = null
  for (const bytes of [legacy, await fixture('v0.2.0-alpha.1'), english]) {
    const store = await openProject(project, model)
    revision = await store.write(bytes, revision)
    await writeFile(join(dir, '.' + randomUUID() + '.tmp'), 'partial')
    const saved = await (await openProject(project, { ...model, name: 'renamed.glb' })).read()
    assert.equal(saved.review.model.name, 'renamed.glb')
    assert.equal(saved.revision, revision)
    assert.deepEqual(saved.bytes, bytes)
    assert.equal(saved.images.size, 3)
    const [edit, locked] = saved.review.issues
    assert.equal(edit.selectedId, 'Optic@1')
    assert.equal(edit.hit.id, 'Ring@1')
    assert.deepEqual(edit.allowedIds, ['Glass@1'])
    assert.deepEqual(locked.allowedIds, [])
  }
  const files = (await readdir(dir)).filter((name) => name.endsWith('.zip')).sort()
  assert.equal(files.length, 2)
  const recovery = join(dir, files[0]),
    latest = join(dir, files[1])
  assert.equal((await readHandoff(model, recovery)).images.size, 3)
  const store = await openProject(project, model)
  await assert.rejects(createReviewSession({ project, file: demo.file }), { code: 'REVIEW_MISMATCH' })
  await assert.rejects(openProject(project, { ...model, modelSha256: '0'.repeat(64) }), {
    code: 'REVIEW_MISMATCH'
  })
  await writeFile(latest, 'truncated')
  await assert.rejects(openProject(project, model), { code: 'INVALID_ZIP' })
  await assert.rejects(store.write(empty, revision), { code: 'INVALID_ZIP' })
  assert.equal(await readFile(latest, 'utf8'), 'truncated')
  await unlink(latest)
  await symlink(recovery, latest)
  await assert.rejects(store.read(), { code: 'PROJECT_INVALID' })
  await unlink(latest)
  assert.equal((await store.read()).review.issues.length, 2)
  await writeFile(join(dir, 'v2.json'), '{}')
  await assert.rejects(store.write(empty, revision), { code: 'PROJECT_INVALID' })
})

test('publication failure or a racing link preserves the winner and cleans up staging files', async (t) => {
  const project = await directory(t)
  const store = await openProject(project, model)
  const rev = await store.write(legacy, null)
  const dir = join(project, '.meshreview')
  // Simulate the race precisely between the final head check and publication.
  const link = t.mock.method(fs, 'link', async () => {
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  })
  try {
    syncBuiltinESMExports()
    await assert.rejects(store.write(empty, rev), { code: 'ENOSPC' })
    assert.deepEqual((await store.read()).bytes, legacy)
    assert.equal((await readdir(dir)).length, 1)
    link.mock.mockImplementation(async (_temp, destination) => {
      await writeFile(destination, english, { flag: 'wx' })
      throw Object.assign(new Error('race'), { code: 'EEXIST' })
    })
    await assert.rejects(store.write(empty, rev), { code: 'STORAGE_CONFLICT' })
    assert.deepEqual((await store.read()).bytes, english)
    assert.equal((await readdir(dir)).length, 2)
  } finally {
    link.mock.restore()
    syncBuiltinESMExports()
  }
})

test('project failure cannot fall back to a browser or temporary record', async (t) => {
  const project = await directory(t)
  await assert.rejects(openProject(' ', model), { code: 'PROJECT_INVALID' })
  const dir = join(project, '.meshreview')
  const store = await openProject(project, model)
  assert.equal(await store.matches('absent', 'missing'), false)
  await writeFile(join(dir, 'review-999999999999.zip'), legacy)
  await assert.rejects(store.write(empty, (await store.read()).revision), { code: 'PROJECT_INVALID' })
  await rm(dir, { recursive: true })
  await symlink(tmpdir(), dir)
  await assert.rejects(openProject(project, model), { code: 'PROJECT_INVALID' })
  const docs = createDocuments({ keyOf: assert.fail, read: assert.fail, write: assert.fail })
  const input = {
    options: { name: model.name },
    bytes: source.modelBytes,
    manifest: source.manifest,
    project: { read: () => Promise.reject(new Error('offline')) }
  }
  await assert.rejects(docs.read(input), /offline/)
  assert.equal(docs.hasTemporary, false)
})
