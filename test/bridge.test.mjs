import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createReviewSession } from '../bin/bridge.mjs'
import { readBase } from '../bin/handoff.mjs'
import { contentDigest, exportZip } from '../src/archive.mjs'
import { recolorPocket } from '../src/demo.mjs'
import { hash } from '../src/diff.mjs'
import { buildReview, createIssue } from '../src/review.mjs'
import { createServer, demo } from '../src/server.mjs'

const { model, manifest } = await readBase(demo.file, demo.parts)
const bytes = await readFile(demo.file)
const blue = Buffer.from(recolorPocket(bytes))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const view = {
  position:[1,0,0], target:[0,0,0], up:[0,1,0], zoom:1,
  offsets:{}, detached:[], layout:false, background:'soft', view:'iso'
}
const lens = createIssue({view, selectedId:'Ring@1', allowedIds:['Glass@1'], note:'只改镜片', hasReference:true})
const ring = createIssue({view, selectedId:'Ring@1', allowedIds:['Ring@1'], note:'检查外圈'})
const locked = createIssue({view, selectedId:'Glass@1', note:'只读'})
async function pack(base = model, issues = [lens, ring, locked]) {
  const paths = issues.flatMap(i => [i.image, i.reference].filter(Boolean))
  return exportZip(buildReview(base, issues), new Map(paths.map(key => [key, new Blob([png])])))
}
const zip = await pack()

async function fixture(t, options) {
  const session = await createReviewSession(options)
  t.after(session.close)
  const {url} = session
  const {agent} = await (await fetch(url+'boot.json')).json()
  const headers = {'X-MeshReview-Token':agent.token}
  const get = path => fetch(new URL(path, url), {headers})
  const post = async (body = zip, extra = {}) => fetch(url+'agent/issues', {
    method:'POST', body, headers:{ ...headers, Origin:new URL(url).origin,
      'X-MeshReview-Cursor':String((await session.call('open_workbench')).data.cursor), ...extra }
  })
  const send = async body => {
    const response = await post(body)
    assert.equal(response.status, 200)
    return response.json()
  }
  return { ...session, agent, headers, get, post, send }
}
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(),'meshreview-bridge-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  return dir
}

test('normal server has no bridge, MCP requires its own token and same origin', async t => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const local = 'http://127.0.0.1:'+server.address().port+'/'
  assert.equal((await (await fetch(local+'boot.json')).json()).agent, undefined)
  assert.equal((await fetch(local+'agent/state')).status, 404)
  assert.equal((await fetch(local+'agent/issues', {method:'POST', body:zip})).status, 405)
  assert.match((await fetch(local)).headers.get('content-security-policy'), /worker-src 'self'/)
  for (const asset of ['heat.mjs','agent.mjs','compare.mjs','dialog.mjs','transport.mjs','language.mjs','src/errors.mjs','src/heat-worker.mjs']) {
    assert.match((await fetch(local+asset)).headers.get('content-type'), /javascript/)
  }

  const {url, agent, headers, get, post, call} = await fixture(t)
  const other = await fixture(t)
  assert.notEqual(agent.token, other.agent.token)
  assert.equal((await fetch(url+'agent/state')).status, 403)
  assert.equal((await get(other.url+'agent/state')).status, 403)
  assert.equal((await fetch(url+'agent/issues', {method:'POST', headers, body:zip})).status, 403)
  assert.equal((await post(zip, {Origin:other.url.slice(0,-1)})).status, 403)
  assert.equal((await post(zip, {'Sec-Fetch-Site':'same-site'})).status, 403)
  const unsupported = await post(zip, {'Content-Type':'text/plain'})
  assert.equal(unsupported.status, 415)
  assert.equal((await unsupported.json()).code, 'ZIP_REQUIRED')
  assert.equal((await get('/agent/issues')).status, 404)
  assert.equal((await get('/bin/bridge.mjs')).status, 404)
  assert.deepEqual((await call('list_issues')).data.issues, [])
  assert.equal((await call('open_workbench')).data.canPublish, false)
  await assert.rejects(call('unknown'), { code: 'UNKNOWN_TOOL' })
})

test('a stale confirmation cannot replace a newer batch or discard unseen agent replies', async t => {
  const {send, post, call} = await fixture(t)
  const empty = await pack(model, [])
  const previous = await send()
  const current = await send()
  assert.equal((await post(empty, {'X-MeshReview-Cursor':String(previous.cursor)})).status, 409)
  const {submission} = current
  await call('reply_issue', {id:lens.id, submission, text:'请检查新修订'})
  assert.equal((await post(empty, {'X-MeshReview-Cursor':String(current.cursor)})).status, 409)
  const {data} = await call('list_issues')
  assert.equal(data.submission, submission)
  assert.equal(data.replies.length, 1)
})

test('a reply arriving during ZIP upload prevents the pending withdrawal', {timeout:5000}, async t => {
  const {url, headers, call, send, get} = await fixture(t)
  const first = await send()
  const body = Buffer.from(await (await pack(model, [])).arrayBuffer())
  // Hold the body until the server has accepted the headers, without a timer.
  const upload = request(url+'agent/issues', {method:'POST', headers:{
    ...headers, Origin:new URL(url).origin, Expect:'100-continue',
    'Content-Type':'application/zip', 'Content-Length':body.length, 'X-MeshReview-Cursor':first.cursor
  }})
  t.after(() => upload.destroy())
  upload.flushHeaders()
  await once(upload, 'continue')
  const {data:{reply}} = await call('reply_issue', {id:lens.id, submission:first.submission, text:'请保留这条回复'})
  upload.end(body)
  const [response] = await once(upload, 'response')
  response.resume()
  assert.equal(response.statusCode, 409)
  assert.deepEqual(await (await get('/agent/state')).json(), {...first, cursor:first.cursor+1, replies:[reply]})
})

test('invalid session options fail before opening a workbench', async t => {
  const parts = join(await temporary(t), 'parts.json')
  await writeFile(parts, 'null')
  await assert.rejects(createReviewSession({parts}), { code: 'INVALID_MODEL_PATH' })
  await assert.rejects(createReviewSession({file:demo.file, parts}), { code: 'INVALID_MANIFEST' })
  await assert.rejects(createReviewSession({root:''}), { code: 'INVALID_ROOT' })
})

test('opening a model without a manifest stays read-only even with a revision root', async t => {
  const root = await temporary(t)
  const file = demo.file
  const {call, agent, send, get, post} = await fixture(t,{file,root})
  assert.equal((await call('open_workbench')).data.mode, 'nodes')
  assert.equal(agent.manifestSha256,null)
  assert.equal(agent.canPublish,false)
  assert.equal((await get('/parts.json')).status,404)
  assert.equal((await post()).status,400)
  const {submission} = await send(await pack((await readBase(file)).model,[locked]))
  const id = locked.id
  await call('reply_issue',{id,submission,text:'仅检视'})
  await assert.rejects(call('publish_revision',{id,submission,file:'blue.glb'}), { code: 'ISSUE_READ_ONLY' })
  await assert.rejects(createReviewSession({root:file}), { code: 'INVALID_ROOT' })
  await assert.rejects(createReviewSession({file:join(root,'missing.glb')}), {code:'ENOENT'})
})

test('browser matches bilingual submissions by review content, keeping wire hashes and MCP results intact', async t => {
  const {send, get, call} = await fixture(t)
  const review = buildReview(model, [lens])
  const images = new Map([[lens.image, new Blob([png])], [lens.reference, new Blob([png])]])
  const zh = await send(await exportZip(review, images))
  const en = await send(await exportZip(review, images, 'en'))
  assert.notEqual(zh.submission, en.submission)
  assert.notEqual(zh.zipSha256, en.zipSha256)
  assert.equal(zh.contentSha256, en.contentSha256)
  assert.equal(en.contentSha256, await contentDigest(review, images))
  assert.equal((await (await get('/agent/state')).json()).contentSha256, en.contentSha256)
  const {data} = await call('list_issues')
  assert.equal(data.zipSha256, en.zipSha256)
  assert.ok(!Object.hasOwn(data, 'contentSha256'))
  for (const change of [{allowedIds:[]}, {note:'changed'}, {selectedId:'Body@1'}, {view:{...view, zoom:2}}]) {
    const changed = await send(await exportZip(buildReview(model, [{...lens, ...change}]), images))
    assert.notEqual(changed.contentSha256, en.contentSha256)
  }
  for (const path of images.keys()) {
    const changed = new Map(images).set(path, new Blob(['different bytes']))
    assert.notEqual(await contentDigest(review, changed), en.contentSha256)
    changed.delete(path)
    await assert.rejects(contentDigest(review, changed), {code:'ATTACHMENT_SIZE'})
  }
})

test('only verified ZIP replaces the batch, state excludes notes and images, replies are scoped', async t => {
  const {call, get, send, post} = await fixture(t)
  const waiting = call('wait_for_changes', {cursor:0})
  const first = await send()
  const {submission, cursor} = first
  assert.deepEqual((await waiting).data, {changed:true, submission, cursor})
  assert.equal(first.zipSha256, await hash(await zip.arrayBuffer()))
  assert.deepEqual(first.ids, [lens.id, ring.id, locked.id])
  const id = lens.id
  assert.equal((await call('get_issue',{id})).images, undefined)
  await assert.rejects(call('get_issue',{id, images:'yes'}), { code: 'INVALID_IMAGES_FLAG' })
  const result = await call('get_issue',{id, images:true})
  assert.equal(result.images.length, 2)
  assert.deepEqual(Buffer.from(result.images[0].data,'base64'), png)
  result.data.issue.allowedIds.push('Ring@1')
  assert.deepEqual((await call('get_issue',{id})).data.issue.allowedIds, ['Glass@1'])
  await assert.rejects(call('publish_revision',{id, submission, file:'blue.glb'}), { code: 'ROOT_REQUIRED' })
  await assert.rejects(call('reply_issue',{id, submission, text:' '}), { code: 'INVALID_REPLY' })
  const {data:{reply}} = await call('reply_issue',{id, submission, text:'已定位'})
  assert.deepEqual((await call('get_issue',{id:ring.id})).data.replies, [])
  for (const invalid of [zip.slice(0,-1,'application/zip'),
    await pack({...model, modelSha256:'0'.repeat(64)}), await pack({...model, manifestSha256:'a'.repeat(64)})]) {
    assert.equal((await post(invalid)).status, 400)
  }
  const state = await (await get('/agent/state')).json()
  assert.deepEqual(state, {...first, cursor:cursor+1, replies:[reply]})
  assert.ok(!JSON.stringify(state).includes(lens.note))
  const next = await send()
  assert.notEqual(next.submission, submission)
  assert.deepEqual(next.replies, [])
  await assert.rejects(call('reply_issue',{id, submission, text:'旧回复'}), { code: 'STALE_SUBMISSION' })
  await assert.rejects(call('publish_revision',{id, submission, file:'blue.glb'}), { code: 'STALE_SUBMISSION' })
  assert.deepEqual((await send(await pack(model, []))).ids, [])
  await assert.rejects(call('get_issue',{id}), { code: 'ISSUE_NOT_FOUND' })
})

test('bounded wait returns promptly on timeout, cancellation, change and session close', async t => {
  const {call, close} = await fixture(t)
  for (const args of [{cursor:-1}, {cursor:0,timeoutMs:99}, {cursor:0,timeoutMs:30001}]) {
    await assert.rejects(call('wait_for_changes',args))
  }
  assert.equal((await call('wait_for_changes',{cursor:0,timeoutMs:100})).data.changed, false)
  const controller = new AbortController()
  const pending = call('wait_for_changes', {cursor:0}, controller.signal)
  controller.abort()
  await assert.rejects(pending, {name:'AbortError'})
  const closing = assert.rejects(call('wait_for_changes',{cursor:0}), { code: 'SESSION_CLOSED' })
  await close()
  await closing
  await assert.rejects(call('open_workbench'), { code: 'SESSION_CLOSED' })
})

test('publication checks one issue only, freezes source and revision bytes and clears stale URLs', async t => {
  const root = await temporary(t)
  const file = join(root,'source.glb'), parts = join(root,'parts.json')
  await writeFile(file, bytes)
  const pinned = JSON.stringify({...manifest, modelSha256:model.modelSha256})
  await writeFile(parts, pinned)
  const {model:base} = await readBase(file,parts)
  const {call, send, get, agent} = await fixture(t,{root,file,parts})
  assert.equal(agent.canPublish,true)
  await writeFile(file, 'replaced')
  await writeFile(parts, '{}')
  assert.deepEqual(Buffer.from(await (await get('/model.glb')).arrayBuffer()), bytes)
  assert.equal(await (await get('/parts.json')).text(), pinned)
  const archive = await pack(base)
  const {submission} = await send(archive)
  const publish = (id, file) => call('publish_revision',{id, submission, file}).then(r => r.data)
  const revised = join(root,'blue.glb')
  await writeFile(revised, blue)
  await assert.rejects(publish(locked.id,'blue.glb'), { code: 'ISSUE_READ_ONLY' })
  assert.equal((await publish(ring.id,'blue.glb')).published,false)
  const approved = await publish(lens.id,'blue.glb')
  assert.equal(approved.published,true)
  assert.equal(approved.revision.modelSha256, await hash(blue))
  const {url} = approved.revision
  await writeFile(revised, Buffer.from(recolorPocket(bytes, true)))
  const refused = await publish(lens.id,'blue.glb')
  assert.equal(refused.published,false)
  assert.deepEqual(refused.diff.unexpected,['Ring@1'])
  assert.deepEqual(Buffer.from(await (await get(url)).arrayBuffer()), blue)
  assert.deepEqual((await (await get('/agent/state')).json()).revisions,[approved.revision])
  await writeFile(revised,bytes)
  const replacement = await publish(lens.id,'blue.glb')
  assert.equal((await get(url)).status,404)
  assert.equal((await get(replacement.revision.url)).status,200)
  await send(archive)
  assert.equal((await get(replacement.revision.url)).status,404)
})

for (const [fault, code] of [
  ['NaN', 'GLB_NONFINITE'], ['bad index', 'GLB_INDEX_RANGE'], ['partial face', 'GLB_INCOMPLETE_TRIANGLES'],
  ['null bounds', 'GLB_BOUNDS_INVALID'], ['stale bounds', 'GLB_BOUNDS_MISMATCH']
]) {
  test('invalid lens revision preserves cursor, candidate and download URL · '+fault, async t => {
    const root = await temporary(t)
    const {send, call, get} = await fixture(t, {root})
    const {submission} = await send()
    const file = 'lens.glb'
    const publish = () => call('publish_revision', {id:lens.id, submission, file})
    await writeFile(join(root,file), blue)
    const {data:{revision, cursor}} = await publish()

    const changed = Buffer.from(bytes)
    const end = 20 + changed.readUInt32LE(12)
    const g = JSON.parse(changed.subarray(20,end))
    const p = g.meshes[g.nodes.find(n => n.name === 'Glass@1').mesh].primitives[0]
    const pos = g.accessors[p.attributes.POSITION], indices = g.accessors[p.indices]
    const offset = a => end + 8 + (g.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (fault === 'NaN') changed.writeFloatLE(NaN, offset(pos))
    else if (fault === 'bad index') changed.writeUInt16LE(pos.count, offset(indices))
    else {
      if (fault === 'null bounds') pos.min = null
      else if (fault === 'stale bounds') pos.max = [1000,1000,1000]
      else indices.count--
      changed.fill(32,20,end).write(JSON.stringify(g),20)
    }
    await writeFile(join(root,file), changed)
    await assert.rejects(publish(), { code })
    const state = await (await get('/agent/state')).json()
    assert.equal(state.cursor, cursor)
    assert.deepEqual(state.revisions, [revision])
    const download = await get(revision.url)
    assert.equal(download.status, 200)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), blue)
  })
}

test('revision paths stay inside the explicit root, including directory links', async t => {
  const dir = await temporary(t), root = join(dir,'permitted')
  await mkdir(root)
  await writeFile(join(dir,'outside.glb'),blue)
  await symlink(dir, join(root,'elsewhere'), 'junction')
  const {call, send} = await fixture(t, {root})
  const {submission} = await send()
  for (const file of ['../outside.glb', '..\\outside.glb', join(dir,'outside.glb'),
    'elsewhere/outside.glb', 'C:\\outside.glb', 'C:outside.glb', 'name.txt']) {
    await assert.rejects(call('publish_revision',{id:lens.id, submission, file}),
      { code: file === 'elsewhere/outside.glb' ? 'REVISION_OUTSIDE_ROOT' : 'REVISION_PATH' })
  }
})

test('even an in-scope change needs review when a numeric binding becomes uncertain', async t => {
  const root = await temporary(t)
  const parts = join(root,'parts.json')
  const mapping = structuredClone(manifest)
  mapping.steps.flatMap(s => s.parts).find(p => p.id === 'Glass@1').node = model.parts.find(p => p.id === 'Glass@1').rootNode
  await writeFile(parts, JSON.stringify(mapping))
  const {model:source} = await readBase(demo.file, parts)
  const {call, get, send} = await fixture(t, {file:demo.file, parts, root})
  const {submission} = await send(await pack(source))
  const altered = Buffer.from(blue)
  const end = 20 + altered.readUInt32LE(12)
  const gltf = JSON.parse(altered.subarray(20,end))
  delete gltf.nodes.find(n => n.name === 'Glass@1').name
  altered.fill(32,20,end).write(JSON.stringify(gltf),20)
  await writeFile(join(root,'renamed.glb'),altered)
  const {data} = await call('publish_revision',{id:lens.id, submission, file:'renamed.glb'})
  assert.equal(data.published,false)
  assert.deepEqual(data.diff.unexpected,[])
  assert.deepEqual(data.diff.uncertain,['Glass@1'])
  assert.deepEqual((await (await get('/agent/state')).json()).revisions,[])
})
