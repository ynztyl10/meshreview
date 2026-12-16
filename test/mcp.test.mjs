import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { readBase } from '../bin/handoff.mjs'
import { exportZip } from '../src/archive.mjs'
import { recolorPocket } from '../src/demo.mjs'
import { buildReview, createIssue } from '../src/review.mjs'
import { demo } from '../src/server.mjs'

const cli = fileURLToPath(new URL('../bin/meshreview.mjs', import.meta.url))
const timeout = { timeout: 10000 }
const init = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
const toolNames = ['open_workbench', 'list_issues', 'get_issue', 'wait_for_changes', 'reply_issue', 'publish_revision']

// Use the shipped entry point. Every stdout line, including the very first one, must be a response.
function launch(t, ...args) {
  const child = spawn(process.execPath, [cli, 'mcp', ...args], { cwd: tmpdir() })
  const exit = once(child, 'close')
  t.after(() => { if (child.exitCode === null) child.kill() })
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let stderr = '', next = 0
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  const raw = line => child.stdin.write(line + '\n')
  const send = (method, params, id) => raw(JSON.stringify({ jsonrpc: '2.0', method, params, id }))
  async function read(id) {
    const { value, done } = await output.next()
    assert.ok(!done, stderr || 'MCP server closed unexpectedly')
    const message = JSON.parse(value)
    assert.equal(message.jsonrpc, '2.0')
    assert.equal(message.id, id)
    return message
  }
  function request(method, params) {
    const id = next++
    send(method, params, id)
    return read(id)
  }
  async function initialize(protocolVersion = init.protocolVersion) {
    const { result } = await request('initialize', { ...init, protocolVersion })
    assert.equal(result.protocolVersion, protocolVersion)
    assert.equal(result.serverInfo.name, 'meshreview')
    assert.deepEqual(result.capabilities, { tools: {} })
    send('notifications/initialized')
  }
  async function call(name, args) {
    const { result, error } = await request('tools/call', { name, arguments: args })
    assert.equal(error, undefined)
    assert.ok(!result.isError, result.content[0].text)
    return unpack(result)
  }
  async function close() {
    if (!child.stdin.writableEnded) child.stdin.end()
    const [status] = await exit
    assert.equal(status, 0, stderr)
    assert.equal((await output.next()).done, true, 'Unexpected extra stdout')
  }
  return { raw, send, read, request, initialize, call, close, child }
}

function unpack({ content }) {
  assert.equal(content[0].type, 'text')
  return JSON.parse(content[0].text)
}

test('invalid model fails the MCP launch on stderr without substituting the sample', () => {
  const result = spawnSync(process.execPath, [cli, 'mcp', join(demo.file, 'missing.glb')], { encoding: 'utf8', timeout: 5000 })
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stderr).ok, false)
  assert.equal(result.stdout, '')
})

test('MCP accepts a UTF-8 BOM on a manifest and serves its original bytes', timeout, async t => {
  const root = await mkdtemp(join(tmpdir(), 'mr-mcp-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const parts = join(root, 'parts.json')
  const bytes = Buffer.from('\ufeff' + await readFile(demo.parts, 'utf8'))
  await writeFile(parts, bytes)
  const c = launch(t, demo.file, '--parts', parts)
  await c.initialize()
  const { url, manifestSha256 } = await c.call('open_workbench')
  const boot=await (await fetch(url+'boot.json')).json()
  assert.ok(boot.project.automatic)
  assert.equal(boot.recent,undefined)
  assert.equal(manifestSha256, (await readBase(demo.file, demo.parts)).model.manifestSha256)
  assert.deepEqual(Buffer.from(await (await fetch(url + 'parts.json')).arrayBuffer()), bytes)
  await c.close()
})

test('stdio reopens a project without granting the client access to saved notes', timeout, async t => {
  const project = await mkdtemp(join(tmpdir(),'mr-private-'))
  t.after(()=>rm(project,{recursive:true,force:true}))
  const bytes = Buffer.from(await readFile(new URL('./fixtures/report-v1-en.zip.b64',import.meta.url),'utf8'),'base64')
  for (const first of [true,false]) {
    const c = launch(t,'--project',project,'--port','0')
    await c.initialize()
    const {url} = await c.call('open_workbench')
    const boot = await (await fetch(url+'boot.json')).json()
    const headers = {'X-MeshReview-Token':boot.project.token, Origin:new URL(url).origin}
    if (first) {
      const response = await fetch(url+'project/review',{method:'POST', body:bytes,
        headers:{...headers,'Content-Type':'application/zip','X-MeshReview-Revision':'none'}})
      assert.equal(response.status,204)
    }
    assert.deepEqual(Buffer.from(await (await fetch(url+'project/review',{headers})).arrayBuffer()),bytes)
    assert.deepEqual((await c.call('list_issues')).issues,[])
    await c.close()
  }
})

test('stdio negotiates legacy versions, rejects malformed requests and validates arguments', timeout, async t => {
  const c = launch(t)
  c.raw('{')
  assert.equal((await c.read(null)).error.code, -32700)
  c.raw('[]')
  assert.equal((await c.read(null)).error.code, -32600)
  c.send('notifications/cancelled', null)
  c.send('ping', {}, false)
  assert.equal((await c.read(null)).error.code, -32600)
  assert.equal((await c.request('ping', { _meta: [] })).error.code, -32602)
  assert.deepEqual((await c.request('ping')).result, {})
  assert.equal((await c.request('tools/list')).error.code, -32602)
  assert.equal((await c.request('initialize', {})).error.code, -32602)
  const { result } = await c.request('initialize', { ...init, protocolVersion: 'unknown' })
  assert.equal(result.protocolVersion, '2025-11-25')
  assert.equal((await c.request('tools/list')).error.code, -32602)
  c.send('notifications/initialized')
  c.send('notifications/unknown')
  assert.equal((await c.request('initialize', init)).error.code, -32600)
  assert.equal((await c.request('unknown')).error.code, -32601)
  assert.equal((await c.request('tools/list', { cursor: 'old' })).error.code, -32602)
  const { tools } = (await c.request('tools/list')).result
  assert.deepEqual(tools.map(tool => tool.name), toolNames)
  assert.ok(tools.every(tool => tool.inputSchema.additionalProperties === false))
  for (const params of [{}, { name: 'toString' }, { name: 'list_issues', arguments: [] }])
    assert.equal((await c.request('tools/call', params)).error.code, -32602)
  for (const [name, args, code] of [
    ['open_workbench', { file: demo.file }, 'UNKNOWN_ARGUMENT'], ['list_issues', { constructor: true }, 'UNKNOWN_ARGUMENT'],
    ['wait_for_changes', {}, 'MISSING_ARGUMENT'], ['wait_for_changes', { cursor: -1 }, 'ARGUMENT_RANGE'], ['wait_for_changes', { cursor: 0.5 }, 'ARGUMENT_RANGE'],
    ['wait_for_changes', { cursor: 0, timeoutMs: 99 }, 'ARGUMENT_RANGE'], ['wait_for_changes', { cursor: 0, timeoutMs: 30001 }, 'ARGUMENT_RANGE'],
    ['get_issue', { id: 'unknown', images: 'true' }, 'ARGUMENT_TYPE'], ['reply_issue', { id: 'unknown', text: 'test' }, 'MISSING_ARGUMENT'],
    ['publish_revision', { id: 'unknown', submission: 'stale', file: false }, 'ARGUMENT_TYPE']
  ]) {
    const { result } = await c.request('tools/call', { name, arguments: args })
    assert.equal(result.isError, true)
    assert.equal(unpack(result).code, code)
    assert.ok(unpack(result).error)
  }
  assert.equal((await c.call('open_workbench')).canPublish, false)
  await c.close()
})

test('modern discover and inline requests require independent protocol metadata', timeout, async t => {
  const c = launch(t, demo.file, '--parts', demo.parts)
  const discover = _meta => c.request('server/discover', { _meta })
  assert.equal((await discover()).error.code, -32602)
  assert.equal((await discover({ 'io.modelcontextprotocol/protocolVersion': '2026-07-28' })).error.code, -32602)
  assert.equal((await discover({ ...meta, 'io.modelcontextprotocol/clientInfo': {} })).error.code, -32602)
  const unsupported = await discover({ ...meta, 'io.modelcontextprotocol/protocolVersion': 'unknown' })
  assert.equal(unsupported.error.code, -32022)
  const { result } = await discover(meta)
  assert.deepEqual(result.supportedVersions, unsupported.error.data.supported)
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'meshreview')
  assert.equal((await c.request('tools/list')).error.code, -32602)
  const list = (await c.request('tools/list', { _meta: meta })).result
  assert.deepEqual(list.tools.map(tool => tool.name), toolNames)
  const opened = (await c.request('tools/call', { _meta: meta, name: 'open_workbench' })).result
  assert.equal(opened.resultType, 'complete')
  assert.equal(unpack(opened).sample, false)
  assert.equal(unpack(opened).count, 9)
  await c.close()
})

test('long polls do not block ping, cancellation has no response and EOF aborts a live wait', timeout, async t => {
  const c = launch(t)
  await c.initialize('2025-06-18')
  const { cursor } = await c.call('list_issues')
  const wait = id => c.send('tools/call', { name: 'wait_for_changes', arguments: { cursor, timeoutMs: 30000 } }, id)
  wait('cancelled')
  assert.deepEqual((await c.request('ping')).result, {})
  c.send('notifications/cancelled', { requestId: 'cancelled' })
  assert.equal((await c.call('wait_for_changes', { cursor, timeoutMs: 100 })).changed, false)
  wait('still waiting')
  for (let i = 1; i < 16; i++) wait('slot-' + i)
  const busy = await c.request('tools/call', { name: 'list_issues' })
  assert.equal(unpack(busy.result).code, 'REQUEST_LIMIT')
  assert.deepEqual((await c.request('ping')).result, {})
  await c.close()
})

async function attachmentBatch(c, screenshot, reference) {
  const { url, cursor } = await c.call('open_workbench')
  const { agent } = await (await fetch(url + 'boot.json')).json()
  const { model } = await readBase(demo.file, demo.parts)
  const view = { position: [1, 0, 0], target: [0, 0, 0], up: [0, 1, 0], zoom: 1,
    offsets: {}, detached: [], layout: false, background: 'soft', view: 'iso' }
  const issue = createIssue({ note: '只改镜片', selectedId: 'Glass@1', allowedIds: ['Glass@1'], view, hasReference: !!reference })
  const images = new Map([[issue.image, new Blob([screenshot])]])
  if (reference) images.set(issue.reference, new Blob([reference]))
  const body = await exportZip(buildReview(model, [issue]), images)
  const sent = await fetch(url + 'agent/issues', { method: 'POST', body,
    headers: { Origin: new URL(url).origin, 'X-MeshReview-Token': agent.token, 'X-MeshReview-Cursor': String(cursor) } })
  assert.equal(sent.status, 200)
  return { url, agent, id: issue.id, ...await sent.json() }
}

// Use uncompressed RGBA so a pair of valid PNGs reliably exceeds the OS pipe buffer.
function solidPng(value) {
  const chunk = (name, body) => {
    const bytes = Buffer.alloc(body.length + 12)
    bytes.writeUInt32BE(body.length)
    bytes.write(name, 4)
    body.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.from('00000200000002000806000000', 'hex') // 512 x 512, 8-bit RGBA
  const row = Buffer.alloc(1 + 512 * 4, value)
  row[0] = 0
  const pixels = deflateSync(Buffer.concat(Array(512).fill(row)), { level: 0 })
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
}

async function pausedReader(t, timeoutMs) {
  const c = launch(t)
  await c.initialize()
  const images = [solidPng(128), solidPng(255)]
  const { url, id, cursor } = await attachmentBatch(c, ...images)
  c.send('tools/call', { name: 'wait_for_changes', arguments: { cursor, timeoutMs } }, 'wait')
  c.child.stdout.once('data', () => c.child.stdout.pause())
  const started = once(c.child.stdout, 'data')
  c.send('tools/call', { name: 'get_issue', arguments: { id, images: true } }, 'images')
  await started
  c.send('ping', {}, 'ping')
  c.send('notifications/cancelled', { requestId: 'wait' })
  c.send('tools/call', { name: 'list_issues' }, 'queued')
  return { c, url, images, id }
}

test('EOF during a blocked image response releases the HTTP listener and exits without drain', timeout, async t => {
  const { c, url } = await pausedReader(t, 30000)
  const exit = once(c.child, 'exit', { signal: AbortSignal.timeout(2000) })
  c.child.stdin.end()
  await delay(150)
  await assert.rejects(fetch(url + 'boot.json'))
  const [status] = await exit
  assert.equal(status, 0)
})

test('a slow reader gets both intact images and ping across EOF, but no cancelled poll', timeout, async t => {
  const { c, images, id } = await pausedReader(t, 500)
  c.send('tools/call', { name: 'get_issue', arguments: { id, images: true } }, 'skip')
  c.send('notifications/cancelled', { requestId: 'skip' })
  await delay(650)
  c.child.stdin.end()
  // Keep reading at a reduced rate for longer than the shutdown grace period.
  c.child.stdout.on('data', () => {
    c.child.stdout.pause()
    setTimeout(() => c.child.stdout.resume(), 25)
  })
  c.child.stdout.resume()
  const { result } = await c.read('images')
  assert.deepEqual(result.content.slice(1), images.map(bytes => ({ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') })))
  assert.deepEqual((await c.read('ping')).result, {})
  assert.equal(unpack((await c.read('queued')).result).issues[0].id, id)
  await c.close()
})

test('a broken stdout pipe stops the workbench even with stdin open', timeout, async t => {
  const { c, url } = await pausedReader(t, 30000)
  const exit = once(c.child, 'exit', { signal: AbortSignal.timeout(2000) })
  c.child.stdout.destroy()
  const [status] = await exit
  assert.equal(status, 0)
  await assert.rejects(fetch(url + 'boot.json'))
})

test('browser ZIP wakes stdio and the exact issue can receive a reply and a bounded revision', timeout, async t => {
  const root = await mkdtemp(join(tmpdir(), 'mr-mcp-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const c = launch(t, '--root', root)
  await c.initialize()
  const { url, cursor, sample, canPublish, token } = await c.call('open_workbench')
  assert.ok(sample && canPublish)
  assert.equal(token, undefined)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const wait = { name: 'wait_for_changes', arguments: { cursor } }
  c.send('tools/call', wait, 'cancel')
  c.send('tools/call', wait, 'waiting')
  c.send('notifications/cancelled', { requestId: 'cancel' })
  assert.deepEqual((await c.request('ping')).result, {})
  const { agent, id } = await attachmentBatch(c, Buffer.from(png, 'base64'))
  const change = unpack((await c.read('waiting')).result)
  assert.ok(change.changed && change.cursor > cursor)
  const { issues, submission } = await c.call('list_issues')
  assert.equal(issues[0].id, id)
  assert.equal(submission, change.submission)
  const details = (await c.request('tools/call', { name: 'get_issue', arguments: { id } })).result
  assert.equal(details.content.length, 1)
  assert.deepEqual(unpack(details).issue.allowedIds, ['Glass@1'])
  const withImages = (await c.request('tools/call', { name: 'get_issue', arguments: { id, images: true } })).result
  assert.deepEqual(withImages.content.slice(1), [{ type: 'image', mimeType: 'image/png', data: png }])
  const text = '已核对镜片。\n请查看修订。'
  const stale = await c.request('tools/call', { name: 'reply_issue', arguments: { id, submission: 'stale', text } })
  assert.equal(stale.result.isError, true)
  assert.equal((await c.call('reply_issue', { id, submission, text })).reply.text, text)
  const limit = '🔎'.repeat(4000)
  assert.equal((await c.call('reply_issue', { id, submission, text: limit })).reply.text, limit)
  for (const long of [limit + '字', '🔎'.repeat(2001) + '字'.repeat(2000)]) {
    const tooLong = await c.request('tools/call', { name: 'reply_issue', arguments: { id, submission, text: long } })
    assert.equal(tooLong.result.isError, true)
  }
  const missing = await c.request('tools/call', { name:'publish_revision', arguments:{ id, submission, file:'missing.glb' } })
  assert.equal(missing.result.isError, true)
  assert.equal(unpack(missing.result).code, 'REVISION_UNREADABLE')
  assert.ok(!unpack(missing.result).error.includes(root))
  // The same malformed GLB must yield the same safe diagnostic on all transports.
  const malformed = Buffer.from(await readFile(demo.file))
  const end = 20 + malformed.readUInt32LE(12)
  const gltf = JSON.parse(malformed.subarray(20,end))
  gltf.extensionsUsed = [{name:'private-metadata'}]
  const json = Buffer.from(JSON.stringify(gltf))
  const padding = Buffer.alloc((4-json.length%4)%4,32)
  const bytes = Buffer.concat([malformed.subarray(0,20),json,padding,malformed.subarray(end)])
  bytes.writeUInt32LE(bytes.length,8)
  bytes.writeUInt32LE(json.length+padding.length,12)
  const broken = join(root,'broken.glb')
  await writeFile(broken,bytes)
  const rejected = await c.request('tools/call', {
    name:'publish_revision',arguments:{id,submission,file:'broken.glb'}
  })
  assert.equal(rejected.result.isError,true)
  const diagnostic = unpack(rejected.result)
  assert.equal(diagnostic.code,'GLB_EXTENSION_LIST')
  assert.ok(!JSON.stringify(diagnostic).includes('private-metadata'))
  for (const args of [['start',broken], ['diff',demo.file,broken]]) {
    const result = spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:5000})
    assert.equal(result.status,1,result.stderr)
    assert.deepEqual(JSON.parse(result.stderr),{ok:false,...diagnostic})
  }
  const file = '镜片 v2.glb'
  const revised = Buffer.from(recolorPocket(await readFile(demo.file)))
  await writeFile(join(root, file), revised)
  const revision = await c.call('publish_revision', { id, submission, file })
  assert.ok(revision.published && revision.diff.ok)
  const get = path => fetch(new URL(path, url), { headers: { 'X-MeshReview-Token': agent.token } })
  const state = await (await get('/agent/state')).json()
  assert.deepEqual(state.replies.map(row => row.text), [text, limit])
  assert.equal(state.revisions[0].id, id)
  assert.deepEqual(Buffer.from(await (await get(state.revisions[0].url)).arrayBuffer()), revised)
  await c.close()
})
