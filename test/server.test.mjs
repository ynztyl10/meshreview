import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer as createListener } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, demo } from '../src/server.mjs'
import { inspectModel } from '../src/model.mjs'
import { buildReview, createIssue } from '../src/review.mjs'

const cli = fileURLToPath(new URL('../bin/meshreview.mjs', import.meta.url))
const host = '127.0.0.1'

async function serve(t, options) {
  const server = createServer(options)
  t.after(() => server.close())
  server.listen(0, host)
  await once(server, 'listening')
  return server.address().port
}

// Send the path as written. URL and fetch would silently normalize dot segments.
function get(port, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({host, port, path, method, headers, agent:false}, res => {
      const data = []
      res.on('data', chunk => data.push(chunk))
      res.on('error', reject)
      res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(data)}))
    })
    req.on('error', reject)
    req.end()
  })
}

test('only supported server preferences override browser language negotiation', async t => {
  const original = process.env.MESHREVIEW_LANG
  try {
    for (const [value, expected] of [['fr-FR', undefined], ['bad tag', undefined], ['en_GB', 'en'], ['zh-CN', 'zh']]) {
      process.env.MESHREVIEW_LANG = value
      const home = await get(await serve(t), '/')
      assert.equal(home.body.toString().match(/<html data-language="([^"]+)"/)?.[1], expected, value)
    }
  } finally {
    if (original === undefined) delete process.env.MESHREVIEW_LANG
    else process.env.MESHREVIEW_LANG = original
  }
})

async function launchHome(t, ...args) {
  const dataHome = mkdtempSync(join(tmpdir(), 'mr-port-'))
  const env = {...process.env, MESHREVIEW_HOME:dataHome}
  t.after(() => rmSync(dataHome, {recursive:true, force:true}))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {env, encoding:'utf8', timeout:4000})
  const child = spawn(process.execPath, [cli, ...args], {env})
  const exit = once(child, 'exit')
  t.after(() => { child.kill(); return exit })
  let log = ''
  child.stderr.on('data', chunk => { log += chunk })
  const [line] = await Promise.race([once(child.stdout, 'data'), exit])
  const url = String(line).trim().split(/\s+/).at(-1)
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/, log)
  const port = Number(new URL(url).port)
  return {port, run, dataHome}
}

test('foreground CLI retries only an implicit busy port and advertises the actual URL', {timeout:10000}, async t => {
  const blocker = createListener()
  try {
    blocker.listen(4687, host)
    await once(blocker, 'listening')
    t.after(() => blocker.close())
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
  }

  const {port, run} = await launchHome(t)
  assert.notEqual(port, 4687)
  assert.ok(JSON.parse((await get(port, '/boot.json')).body).home)
  const opened = run('open', demo.file)
  assert.equal(opened.status, 0, opened.stderr)
  assert.ok(JSON.parse(opened.stdout).url.startsWith('http://127.0.0.1:'+port+'/#project='))

  const conflict = run('--port', '4687')
  assert.equal(conflict.status, 1)
  assert.equal(JSON.parse(conflict.stderr).code, 'PORT_IN_USE')
})

test('CLI without a model serves an independent workbench with an on-demand example', {timeout:10000}, async t => {
  const {port, run, dataHome} = await launchHome(t, '--port', '0')
  const boot=JSON.parse((await get(port,'/boot.json')).body)
  assert.ok(boot.home&&boot.recent.token)
  assert.equal(boot.sample,undefined)
  const opened=run('open',demo.file,'--parts',demo.parts)
  assert.equal(opened.status,0,opened.stderr)
  const result=JSON.parse(opened.stdout)
  assert.equal(result.session,undefined)
  assert.ok(result.url.startsWith('http://127.0.0.1:'+port+'/#project='))
  assert.equal(JSON.parse(run('stop').stderr).code,'NO_BACKGROUND')
  assert.equal(run('open',join(dataHome,'absent.glb')).status,1)
  assert.equal((await get(port,'/boot.json')).status,200)
  assert.equal((await get(port,'/model.glb')).status,404)
  assert.equal((await get(port,'/parts.json')).status,404)
  assert.equal((await get(port,'/project/review')).status,404)
  assert.deepEqual((await get(port,'/sample.glb')).body, readFileSync(demo.file))
  assert.deepEqual((await get(port,'/sample.json')).body, readFileSync(demo.parts))
  const home = await get(port,'/')
  assert.match(home.headers['content-type'], /text\/html/)
  const imports = home.body.toString().match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]
  const digest = createHash('sha256').update(imports).digest('base64')
  assert.ok(home.headers['content-security-policy'].includes('sha256-' + digest))
  for (const path of ['/app.mjs','/src/model.mjs','/three/three.module.js','/addons/loaders/GLTFLoader.js']) {
    assert.match((await get(port,path,{},'HEAD')).headers['content-type'], /javascript/, path)
  }
})

test('a custom model gets only the specified manifest', async t => {
  for (const manifest of [false,true]) {
    const port = await serve(t, {file:demo.file, parts:manifest ? demo.parts : undefined})
    const boot = JSON.parse((await get(port,'/boot.json')).body)
    assert.deepEqual(boot,{name:'pocket.glb', sample:false, manifest})
    assert.equal((await get(port,'/parts.json')).status, manifest ? 200 : 404)
  }
})

test('server permits same-origin reads and restricts resources to the review assets', async t => {
  const port = await serve(t)
  const response = await get(port,'/model.glb?v=2',{origin:'http://' + host + ':' + port},'HEAD')
  assert.equal(response.status,200)
  assert.equal(response.body.length,0)
  assert.equal(response.headers['cross-origin-resource-policy'],'same-origin')
  assert.equal(response.headers['cache-control'],'no-store')
  const navigation={'sec-fetch-site':'cross-site','sec-fetch-mode':'navigate'}
  assert.equal((await get(port,'/',navigation)).status,200)
  assert.equal((await get(port,'/model.glb',navigation)).status,403)
  for (const headers of [{host:'other.invalid'}, {origin:'https://other.invalid'}, {'sec-fetch-site':'cross-site'}]) {
    assert.equal((await get(port,'/model.glb',headers)).status,403)
  }
  assert.equal((await get(port,'/model.glb',{},'POST')).status,405)
  for (const path of ['/package.json','/src/server.mjs','/examples/pocket/pocket.glb',
    '/addons/../../build/three.module.js','/addons/%2e%2e/%2e%2e/build/three.module.js']) {
    assert.equal((await get(port,path)).status,404,path)
  }
})

test('CLI diff respects one issue at a time, verifies the source and distinguishes exit codes', async t => {
  const dir = mkdtempSync(join(tmpdir(),'meshreview-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const revised = join(dir,'edited.glb'), review = join(dir,'review.json')
  const data = readFileSync(demo.file)
  const model = await inspectModel(data,JSON.parse(readFileSync(demo.parts)))
  // Move one vertex of the demo body towards its origin.
  const end = 20 + data.readUInt32LE(12)
  const gltf = JSON.parse(data.subarray(20,end))
  const accessor = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION]
  const offset = end + 8 + (gltf.bufferViews[accessor.bufferView].byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  data.writeFloatLE(data.readFloatLE(offset)*0.5, offset)
  writeFileSync(revised,data)
  const view = {position:[1,1,1], target:[0,0,0], up:[0,1,0], zoom:1, offsets:{}, layout:false,
    detached:[], background:'soft', view:'iso'}
  const issues = ['Body@1','Cap@1'].map(id => createIssue({view, note:'检查边缘', selectedId:'Body@1', allowedIds:[id]}))
  const report = buildReview({...model,name:'pocket.glb'},issues)
  writeFileSync(review,JSON.stringify(report))
  const run = (status, ...args) => {
    const cmd = [cli,'diff',demo.file,revised,'--parts',demo.parts,...args]
    const result = spawnSync(process.execPath,cmd,{encoding:'utf8',timeout:10000})
    assert.equal(result.status,status,result.stderr || result.stdout)
    return JSON.parse(status === 1 ? result.stderr : result.stdout)
  }
  assert.deepEqual(run(2).unexpected,['Body@1'])
  assert.equal(run(1,'--review',review).code,'ISSUE_SELECTION_REQUIRED')
  assert.equal(run(0,'--review',review,'--issue',issues[0].id).ok,true)
  assert.deepEqual(run(2,'--review',review,'--issue',issues[1].id).unexpected,['Body@1'])
  report.issues.pop()
  writeFileSync(review,JSON.stringify(report))
  assert.equal(run(0,'--review',review).ok,true)
  report.model.modelSha256 = '0'.repeat(64)
  writeFileSync(review,JSON.stringify(report))
  assert.equal(run(1,'--review',review).code,'REVIEW_MISMATCH')
})
