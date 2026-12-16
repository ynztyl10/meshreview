import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exportZip } from '../src/archive.mjs'
import { recolorPocket } from '../src/demo.mjs'

// Exercise the bridge with the exact same review and an English README.
// The following browser steps must still show replies and revisions after reload.
export async function submitEnglishArchive(session, {review, images}) {
  const {url} = session
  const {agent} = await (await fetch(url+'boot.json')).json()
  const {data:previous} = await session.call('list_issues')
  const response = await fetch(url+'agent/issues', {
    method:'POST', body:await exportZip(review, images, 'en'),
    headers:{Origin:new URL(url).origin, 'X-MeshReview-Token':agent.token,
      'X-MeshReview-Cursor':String(previous.cursor)}
  })
  assert.equal(response.status, 200)
  const next = await response.json()
  assert.notEqual(next.zipSha256, previous.zipSha256)
  assert.notEqual(next.submission, previous.submission)
}

// Both pages share IndexedDB, but changing a local note does not advance the
// server cursor. Hold the confirmation open while the second page saves.
export async function staleTab(live, session, file) {
  const peer = await live.context().newPage()
  const posts = []
  live.on('request', r => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  try {
    await peer.goto(session.url)
    await peer.click('#notes-tab')
    await peer.locator('.issue').waitFor()
    await live.click('#send')
    await peer.getByText('编辑', {exact:true}).click()
    await peer.uncheck('#allow-list input[value="Glass@1"]')
    await peer.click('#remove-ref')
    await peer.fill('#note', '只读，已移除参考图')
    await peer.click('#save')
    await peer.locator('.preview').filter({hasText:'只读，已移除参考图'}).waitFor()
    assert.equal(await peer.locator('.issue img[alt="参考图"]').count(), 0)
    await live.getByText('确认发送 1 条').click()
    await live.locator('#send:enabled').waitFor()
    assert.deepEqual(posts, [], 'an out-of-date tab must not submit even a single attachment')
    assert.equal((await session.call('list_issues')).data.submission, null)
    await live.locator('#toast').filter({hasText:'刷新'}).waitFor()
    await live.reload()
    await live.click('#notes-tab')
    await live.locator('.preview').filter({hasText:'只读，已移除参考图'}).waitFor()
    // Restore the original, deliberately authorized sample for the rest of the test.
    await live.setInputFiles('#archive', file)
    await live.getByText('确认替换').click()
    await live.locator('.issue img[alt="参考图"]').waitFor()
  } finally { await peer.close() }
}

export async function replaceRevision(live, session, root, bytes, id, submission) {
  const publish = async () => {
    const {data} = await session.call('publish_revision', {id, submission, file:'lens.glb'})
    assert.equal(data.published, true)
    return data.revision
  }
  // A broken replacement must leave the currently open comparison usable.
  const broken = Buffer.from(recolorPocket(bytes))
  const end = 20 + broken.readUInt32LE(12)
  const g = JSON.parse(broken.subarray(20,end))
  const lens = g.nodes.find(n => n.name === 'Glass@1')
  g.accessors[g.meshes[lens.mesh].primitives[0].attributes.POSITION].min = null
  broken.fill(32,20,end).write(JSON.stringify(g),20)
  await writeFile(join(root,'lens.glb'),broken)
  await assert.rejects(publish(), { code: 'GLB_BOUNDS_INVALID' })
  // A text reply must not invalidate the heatmap for an unchanged revision.
  await session.call('reply_issue', {id, submission, text:'仍在核对'})
  await live.locator('.responses').filter({hasText:'仍在核对'}).waitFor()
  assert.equal(await live.locator('.heat-max').innerText(), '0.052')
  await writeFile(join(root, 'lens.glb'), new Uint8Array(recolorPocket(bytes)))
  const next = await publish()
  await live.locator('#dialog-title').filter({hasText:'修订已更新'}).waitFor()
  assert.equal(await live.locator('.heat-stage').count(), 0)
  await live.click('#close')
  await live.getByText('对比修订版').click()
  await live.locator('#dialog-title').filter({hasText:next.modelSha256.slice(0, 8)}).waitFor()
  await live.locator('#dialog-body').filter({hasText:'Glass@1 · 材质'}).waitFor()
  await live.getByText('三维热力图', {exact:true}).click()
  await live.locator('.heat-max').waitFor()
  assert.equal(await live.locator('.heat-max').innerText(), '0')
  await live.click('.heat-foot button')
  // A second tab withdraws while the first tab is looking at the comparison.
  const peer = await live.context().newPage()
  try {
    await peer.goto(session.url)
    await peer.click('#notes-tab')
    await peer.getByText('管理发送').click()
    await peer.getByText('撤回本批').click()
    await peer.getByText('MCP · 尚未发送').waitFor()
    await live.locator('#dialog-title').filter({hasText:'批次已变更'}).waitFor()
    assert.equal(await live.locator('.pair').count(), 0)
    assert.equal(await live.locator('.responses').count(), 0)
    await live.click('#close')
  } finally { await peer.close() }
}

// While POST is pending, one poll fails and the next captures the old batch.
// Deliver that old response only after the server has confirmed the new POST.
export async function sendAcrossDisconnect(live) {
  const state = '**/agent/state', send = '**/agent/issues'
  let pending, delayed, failed = false
  await live.route(send, route => { pending = route })
  await live.route(state, async route => {
    if (!pending) return route.continue()
    if (!failed) {
      failed = true
      return route.fulfill({status:503, body:'{}'})
    }
    const captured = await route.fetch()
    delayed = () => route.fulfill({response:captured})
    await pending.continue()
  })
  await live.click('#send')
  await live.getByText('确认发送 1 条').click()
  await live.getByText('MCP 连接中断').waitFor()
  await live.getByText('已发送至本次 MCP 会话', {exact:true}).waitFor()
  const next = live.waitForRequest(r => r.url().endsWith('/agent/state'))
  await delayed()
  await live.unroute(send)
  await live.unroute(state)
  await next
  await live.getByText('已发送 1 条', {exact:true}).waitFor()
  assert.ok(await live.locator('#send').isEnabled())
}

export async function disconnectedEdit(live) {
  const state = '**/agent/state'
  await live.route(state, route => route.fulfill({status:503, body:'{}'}))
  await live.getByText('MCP 连接中断').waitFor()
  // A fast poll could re-disable a temporarily enabled button before Playwright
  // reads it. Capture every transition during the local save.
  await live.evaluate(() => {
    const send = document.getElementById('send')
    const observer = new MutationObserver(records => {
      if (!send.disabled || records.some(r => r.oldValue === null)) send.dataset.reenabled = 'yes'
    })
    observer.observe(send, {attributes:true, attributeFilter:['disabled'], attributeOldValue:true})
    window.stopObservation = () => observer.disconnect()
  })
  await live.getByText('编辑', {exact:true}).click()
  await live.fill('#note', '这条已修改')
  await live.click('#save')
  await live.locator('.preview').filter({hasText:'这条已修改'}).waitFor()
  assert.equal(await live.locator('#agent span').innerText(), 'MCP 连接中断')
  assert.ok(await live.locator('#send').isDisabled())
  await live.evaluate(() => window.stopObservation())
  assert.equal(await live.locator('#send').getAttribute('data-reenabled'), null)
  await live.unroute(state)
  await live.getByText('Agent 持有其他版本').waitFor()
}
