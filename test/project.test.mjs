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
import { createCatalog } from '../bin/catalog.mjs'
import { prepareWorkspace } from '../bin/workspace.mjs'
import { recolorPocket } from '../src/demo.mjs'
import { createServer, demo } from '../src/server.mjs'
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

test('automatic projects follow model and manifest contents, isolate explicit sessions and support forgetting', async (t) => {
  const home = await directory(t)
  const file = home + '.glb',
    parts = home + '.json'
  await copyFile(demo.file, file)
  await copyFile(demo.parts, parts)
  const old = process.env.MESHREVIEW_HOME
  process.env.MESHREVIEW_HOME = home
  t.after(() => {
    if (old === undefined) delete process.env.MESHREVIEW_HOME
    else process.env.MESHREVIEW_HOME = old
  })
  const catalog = createCatalog()
  const options = await prepareWorkspace(file, parts)
  const launch = async (options, file, parts) => {
    const server = createServer({ file, parts, ...options })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return 'http://127.0.0.1:' + server.address().port + '/'
  }
  const first = await connect(await launch(options, file, parts))
  assert.equal((await first.get()).status, 204)
  await assert.rejects(readdir(home), { code: 'ENOENT' })
  assert.deepEqual(await catalog.list(), [])
  assert.equal((await first.post(legacy, 'none')).status, 204)
  const [entry] = await catalog.list()
  assert.equal(entry.name, '相机 review.glb')
  assert.equal(entry.parts, '相机 review.json')
  const id = entry.id
  const moved = home + '-renamed.glb'
  await fs.rename(file, moved)
  await assert.rejects(catalog.reopen(id), { code: 'RECENT_UNAVAILABLE' })
  await writeFile(parts, JSON.stringify(source.manifest, null, 4))
  const second = await connect(await launch(await prepareWorkspace(moved, parts), moved, parts))
  assert.deepEqual(Buffer.from(await (await second.get()).arrayBuffer()), legacy)
  assert.equal((await catalog.list())[0].name, '相机 review-renamed.glb')
  assert.equal(await catalog.automatic((await readSource(moved)).model, moved).read(), undefined)

  const mcp = await createReviewSession({ file: moved, parts, automatic: true })
  t.after(mcp.close)
  const client = await connect(mcp.url)
  assert.deepEqual(Buffer.from(await (await client.get()).arrayBuffer()), legacy)
  assert.equal((await fetch(mcp.url + 'recent/list')).status, 404)
  assert.equal((await mcp.call('list_issues')).data.submission, null)
  const shared = await client.post(legacy, (await client.get()).headers.get(header), 'agent/issues', {
    [token]: client.agent.token,
    'x-meshreview-cursor': '0'
  })
  assert.equal(shared.status, 200)
  const explicit = await prepareWorkspace(moved, parts, home + '-explicit')
  assert.equal(explicit.recent, undefined)
  assert.equal((await prepareWorkspace(moved, parts, undefined, { browserOnly: true })).project, undefined)

  const url = await launch(await prepareWorkspace())
  const { recent, project } = await (await fetch(url + 'boot.json')).json()
  assert.equal(project, undefined)
  const call = (path, method = 'GET', secret = recent.token) =>
    fetch(url + 'recent/' + path, {
      method,
      headers: { Origin: new URL(url).origin, [token]: secret }
    })
  assert.equal((await call('list', 'GET', client.agent.token)).status, 403)
  assert.equal((await call('list?path=x')).status, 404)
  assert.equal((await call(id + '/review')).status, 404)
  const list = await (await call('list')).json()
  assert.equal(list.length, 1)
  assert.ok(!JSON.stringify(list).includes(home))
  await writeFile(moved, Buffer.from(recolorPocket(source.modelBytes)))
  assert.equal((await call(id + '/open', 'POST')).status, 400)
  assert.equal((await call(id + '/review')).status, 404)
  await copyFile(demo.file, moved)
  assert.deepEqual(Buffer.from(await (await call(id + '/open', 'POST')).arrayBuffer()), source.modelBytes)
  assert.deepEqual(await (await call(id + '/parts.json')).json(), source.manifest)
  const saved = await call(id + '/review')
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()), legacy)
  assert.equal((await call(id + '/forget', 'POST')).status, 200)
  assert.deepEqual(await catalog.list(), [])
  assert.equal((await call(id + '/open', 'POST')).status, 400)
  assert.deepEqual(Buffer.from(await (await second.get()).arrayBuffer()), legacy)
  assert.equal((await catalog.list())[0].id, id)
  assert.deepEqual(
    (await readdir(join(home, '..'))).sort(),
    ['相机 review', '相机 review-explicit', '相机 review-renamed.glb', '相机 review.json'].sort()
  )
})

test('the recent list is bounded, skips unknown or damaged metadata and never accepts arbitrary paths', async (t) => {
  const home = await directory(t),
    catalog = createCatalog(home)
  await assert.rejects(catalog.forget('../other'), { code: 'RECENT_UNAVAILABLE' })
  for (let n = 0; n < 13; n++) {
    const id = n.toString(16).padStart(64, '0') + '-nodes'
    const dir = join(home, 'projects', id)
    await fs.mkdir(dir, { recursive: true })
    const path = join(dir, 'recent.json')
    await writeFile(
      path,
      n === 12
        ? 'bad'
        : JSON.stringify({ version: n === 11 ? 2 : 1, file: join(home, n + '.glb'), parts: null })
    )
    await fs.utimes(path, n + 1, n + 1)
  }
  const list = await catalog.list()
  assert.equal(list.length, 10)
  assert.equal(list[0].name, '10.glb')
  assert.equal(list.at(-1).name, '1.glb')
  await catalog.forget(list[0].id)
  await catalog.forget(list[0].id)
  assert.equal((await catalog.list()).at(-1).name, '0.glb')
  const id = 'f'.repeat(64) + '-nodes'
  await symlink(home, join(home, 'projects', id))
  await assert.rejects(catalog.forget(id), { code: 'RECENT_UNAVAILABLE' })
})

test('foreground CLI without a manifest resumes automatically and browser-only stays independent', async (t) => {
  const home = await directory(t)
  const launch = async (...args) => {
    const child = spawn(process.execPath, ['bin/meshreview.mjs', demo.file, '--port', '0', ...args], {
      env: { ...process.env, MESHREVIEW_HOME: home }
    })
    const exit = once(child, 'exit')
    t.after(() => {
      child.kill()
      return exit
    })
    const [line] = await Promise.race([once(child.stdout, 'data'), exit])
    return String(line).trim().split(/\s+/).at(-1)
  }
  const { model } = await readSource(demo.file)
  const body = await exportZip(buildReview(model, []), new Map())
  const first = await connect(await launch())
  assert.equal((await first.post(body, 'none')).status, 204)
  const second = await connect(await launch())
  assert.deepEqual(await (await second.get()).arrayBuffer(), await body.arrayBuffer())
  const catalog = createCatalog(home)
  const [item] = await catalog.list()
  assert.equal(item.parts, null)
  assert.equal((await catalog.reopen(item.id)).partsBytes, null)
  const legacy = await launch('--browser-only')
  const boot = await (await fetch(legacy + 'boot.json')).json()
  assert.equal(boot.project, undefined)
  assert.equal(boot.recent, undefined)
  assert.equal((await fetch(legacy + 'project/review')).status, 404)
  assert.equal((await fetch(legacy + 'recent/list')).status, 404)
})

test('an unavailable recent index does not invalidate committed snapshots', async (t) => {
  const home = await directory(t)
  const catalog = createCatalog(home)
  const store = catalog.automatic(model, demo.file, demo.parts)
  const dir = join(home, 'projects', store.id)
  await fs.mkdir(join(dir, 'recent.json'), { recursive: true })
  const revision = await store.write(legacy, null)
  assert.equal((await store.read()).revision, revision)
  assert.deepEqual(await catalog.list(), [])
  await assert.rejects(catalog.forget(store.id))
  await fs.rm(join(dir, 'recent.json'), { recursive: true })
  await store.read()
  assert.equal((await catalog.list()).length, 1)
  await fs.rm(join(dir, '.meshreview'), { recursive: true })
  await assert.rejects(catalog.reopen(store.id), { code: 'RECENT_UNAVAILABLE' })
  await assert.rejects(createCatalog(demo.file).list(), { code: 'ENOTDIR' })
})

test('the home workbench verifies selected files, stores only named copies and resumes by content', async (t) => {
  const root = await directory(t)
  const previous = process.env.MESHREVIEW_HOME
  process.env.MESHREVIEW_HOME = root
  t.after(() => {
    if (previous === undefined) delete process.env.MESHREVIEW_HOME
    else process.env.MESHREVIEW_HOME = previous
  })
  const workspace = await prepareWorkspace()
  assert.equal(workspace.source, undefined)
  const server = createServer(workspace)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const headers = { Origin: origin, [token]: workspace.recent.boot.token }
  const query = (path, method = 'GET', body, more) =>
    fetch(origin + '/recent/' + path, { method, headers: { ...headers, ...more }, body })
  const payload = Buffer.concat([source.partsBytes, source.modelBytes])
  const copy = (body = payload, extra = {}) =>
    query('copy', 'POST', body, {
      'x-model-name': encodeURIComponent('相机 demo.glb'),
      'x-manifest-size': String(source.partsBytes.length),
      'Content-Type': 'application/octet-stream',
      ...extra
    })
  for (const overrides of [
    { 'x-model-name': '..%2Fcamera.glb' },
    { 'x-model-name': '%zz' },
    { 'x-model-name': '' },
    { 'x-model-name': 'photo.txt' },
    { 'x-manifest-size': 'abc' },
    { 'x-manifest-size': '-1' },
    { 'x-manifest-size': payload.length },
    { 'Content-Type': 'text/plain' }
  ]) {
    assert.equal((await copy(payload, overrides)).status, 400)
  }
  assert.equal((await copy(Buffer.from('broken'), { 'x-manifest-size': '0' })).status, 400)
  assert.equal((await copy(payload, { [token]: 'wrong' })).status, 403)
  assert.deepEqual(await (await query('list')).json(), [])
  const { id, name } = await (await copy()).json()
  assert.equal(name, '相机 demo.glb')
  assert.equal((await query(id + '/review')).status, 204)
  assert.equal(
    (await query(id + '/review', 'POST', english, { [header]: 'none', 'Content-Type': 'application/zip' }))
      .status,
    204
  )
  const catalog = createCatalog()
  const restored = await catalog.reopen(id)
  assert.deepEqual(restored.modelBytes, source.modelBytes)
  assert.deepEqual(restored.partsBytes, source.partsBytes)
  assert.deepEqual((await restored.store.read()).bytes, english)
  const node = await (await copy(source.modelBytes, { 'x-manifest-size': '0' })).json()
  assert.notEqual(node.id, id)
  assert.equal((await query(node.id + '/parts.json')).status, 404)
  assert.equal((await catalog.reopen(node.id)).partsBytes, null)
  assert.equal((await query(id + '/review')).status, 200)
  assert.equal((await query(node.id + '/review')).status, 204)
  assert.equal((await catalog.register(model, demo.file, demo.parts)).id, id)
  assert.deepEqual((await catalog.automatic(model, demo.file, demo.parts).read()).bytes, english)
})

test('reopening an unannotated project makes it the resume target without creating a review', async (t) => {
  const root = await directory(t)
  const catalog = createCatalog(root)
  const { id } = await catalog.register(model, demo.file, demo.parts)
  const path = join(root, 'projects', id, 'recent.json')
  await fs.utimes(path, 1, 1)
  const nodes = await readSource(demo.file)
  const other = await catalog.register(nodes.model, demo.file)
  await fs.utimes(join(root, 'projects', other.id, 'recent.json'), 2, 2)
  assert.equal((await catalog.list())[0].id, other.id)
  const { store } = await catalog.reopen(id)
  assert.equal(await store.read(), null)
  assert.equal((await catalog.list())[0].id, id)
})

test('an approved copy survives a later CLI open and removal of the original', async (t) => {
  const root = await directory(t)
  const catalog = createCatalog(root)
  const { item, store } = await catalog.copy(model, source.modelBytes, source.partsBytes)
  await store.write(english, null)
  const external = join(root, 'external.glb')
  await copyFile(demo.file, external)
  await catalog.register(model, external, demo.parts)
  await unlink(external)
  const restored = await createCatalog(root).reopen(item.id)
  assert.deepEqual(restored.modelBytes, source.modelBytes)
  assert.deepEqual(restored.partsBytes, source.partsBytes)
  assert.deepEqual((await restored.store.read()).bytes, english)
  await writeFile(join(root, 'projects', item.id, 'model.glb'), Buffer.from(recolorPocket(source.modelBytes)))
  await assert.rejects(catalog.reopen(item.id), { code: 'RECENT_UNAVAILABLE' })
})
