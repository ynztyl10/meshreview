import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { prepareWorkspace } from '../bin/workspace.mjs'
import { createServer, demo } from '../src/server.mjs'
import { createReviewSession } from '../bin/bridge.mjs'

export async function checkProject(browser) {
  const project = await mkdtemp(join(tmpdir(), 'mr-project-'))
  const sessions = []
  const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1390, height: 862 } })
  const errors = []
  async function launch() {
    const session = await createReviewSession({ project })
    sessions.push(session)
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(session.url)
    await page.getByText('Local project', { exact: true }).waitFor()
    await page.click('#notes-tab')
    return { session, page }
  }
  const list = async (session) => (await session.call('list_issues')).data
  try {
    const { page, session } = await launch()
    const encoded = await readFile(new URL('./fixtures/report-v1-en.zip.b64', import.meta.url), 'utf8')
    await page.setInputFiles('#archive', {
      name: 'old.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(encoded, 'base64')
    })
    await page.locator('.issue').nth(1).waitFor()
    assert.equal((await list(session)).submission, null)
    await page.click('#send')
    await page.click('#modal .primary')
    await page.locator('#send').filter({ hasText: 'Manage' }).waitFor()
    const shared = await list(session)
    assert.equal(shared.issues.length, 2)
    await session.call('reply_issue', {
      id: shared.issues[0].id,
      submission: shared.submission,
      text: 'session only'
    })

    const next = await launch()
    assert.notEqual(next.session.url, session.url)
    const peer = next.page
    await peer.locator('.issue').nth(1).waitFor()
    assert.equal(await peer.locator('.issue img').count(), 3)
    assert.deepEqual((await list(next.session)).issues, [])
    assert.deepEqual((await list(next.session)).replies, [])

    // A confirmation that predates a change on another port must not upload.
    const posts = []
    peer.on('request', (r) => {
      if (r.method() === 'POST') posts.push(r.url())
    })
    await peer.click('#send')
    await page.getByText('Edit', { exact: true }).last().click()
    await page.fill('#note', 'saved across ports')
    await page.click('#save')
    await page.locator('.preview').filter({ hasText: 'saved across ports' }).waitFor()
    await peer.click('#modal .primary')
    await peer.locator('#toast').filter({ hasText: 'Refresh' }).waitFor()
    assert.deepEqual(posts, [])
    await peer.getByText('Edit', { exact: true }).last().click()
    await peer.fill('#note', 'unsaved conflicting edit')
    await peer.click('#save')
    await peer.locator('#toast').filter({ hasText: 'Export' }).waitFor()
    assert.equal(await peer.inputValue('#note'), 'unsaved conflicting edit')
    await peer.click('#cancel')
    await page.close()
    await session.close()
    await peer.reload()
    await peer.click('#notes-tab')
    await peer.locator('.preview').filter({ hasText: 'saved across ports' }).waitFor()
    assert.equal((await list(next.session)).submission, null)

    // Even a byte-identical file opened via the picker uses browser storage.
    await peer.click('#open')
    await peer.setInputFiles('#glb-file', demo.file)
    await peer.setInputFiles('#parts-file', demo.parts)
    await peer.click('#dialog-body .primary')
    await peer.getByText('Local workspace', { exact: true }).waitFor()
    await peer.click('#notes-tab')
    assert.equal(await peer.locator('.issue').count(), 0)
    await peer.click('#open')
    await peer.getByText('Load startup model', { exact: true }).click()
    await peer.getByText('Local project', { exact: true }).waitFor()
    await peer.click('#notes-tab')
    await peer.locator('.preview').filter({ hasText: 'saved across ports' }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    for (const session of sessions) await session.close()
    await rm(project, { recursive: true, force: true })
  }
}

export async function checkRecents(browser) {
  const home = await mkdtemp(join(tmpdir(), 'mr-recents-'))
  const servers = []
  const old = process.env.MESHREVIEW_HOME
  process.env.MESHREVIEW_HOME = home
  async function launch(file, parts) {
    const server = createServer({ file, parts, ...(await prepareWorkspace(file, parts)) })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port + '/'
  }
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1250, height: 830 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const visible = (name) => page.getByText(name, { exact: true }).filter({ visible: true }).first()
  try {
    const first = await launch(demo.file, demo.parts)
    await page.goto(first)
    await visible('Local project').waitFor()
    // Create an actual legacy record on this origin using the local picker.
    await page.click('#open')
    await page.setInputFiles('#glb-file', demo.file)
    await page.setInputFiles('#parts-file', demo.parts)
    await visible('Browser only').click()
    await visible('Local workspace').waitFor()
    const encoded = await readFile(new URL('./fixtures/v0.1.0-alpha.3.zip.b64', import.meta.url), 'utf8')
    await page.setInputFiles('#archive', {
      name: 'historical.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(encoded, 'base64')
    })
    await page.locator('.issue').nth(1).waitFor()
    assert.deepEqual(await readdir(home), [])
    await page.reload()
    await visible('Found notes in this browser').waitFor()
    await visible('Cancel').click()
    assert.deepEqual(await readdir(home), [])
    await page.reload()
    await visible('Copy to project').click()
    await page.locator('.issue').nth(1).waitFor()
    assert.equal(await page.locator('.issue img').count(), 3)
    assert.equal(
      await page.evaluate(async () => {
        const db = await import('/storage.mjs')
        const { inspectModel, parseManifest } = await import('/src/model.mjs')
        const m = await inspectModel(
          await (await fetch('/model.glb')).arrayBuffer(),
          parseManifest(await (await fetch('/parts.json')).text())
        )
        return (await db.read(m)).review.issues.length
      }),
      2
    )
    const homeUrl = await launch()
    const sources = []
    page.on('request', (r) => {
      if (r.url().endsWith('.glb')) sources.push(r.url())
    })
    await page.goto(homeUrl + '?lang=zh')
    await visible('最近项目').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.recent-open').waitFor()
    assert.ok(await page.locator('#home-list').evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert.deepEqual(sources, [])
    await page.click('#home-resume')
    await visible('本地项目').waitFor()
    await page.click('#notes-tab')
    await page.locator('.issue').nth(1).waitFor()
    assert.ok(await page.isHidden('#agent'))
    await page.reload()
    await visible('本地项目').waitFor()
    await page.click('#notes-tab')
    await page.locator('.issue').nth(1).waitFor()
    await page.click('#open')
    await page.locator('#dialog-body').getByText('最近项目', { exact: true }).click()
    await page.locator('#dialog-body').getByText('移出列表', { exact: true }).click()
    await visible('暂无最近项目').waitFor()
    await page.click('#close')
    await page.click('#open')
    await visible('工作台首页').click()
    await page.click('#home-sample')
    await page.locator('#badge:not([hidden])').waitFor({ state: 'attached' })
    await page.click('#open')
    await visible('工作台首页').click()
    await page.click('#home-open')
    await page.setInputFiles('#glb-file', demo.file)
    await page.setInputFiles('#parts-file', demo.parts)
    await visible('保留副本并打开').click()
    await visible('本地项目').waitFor()
    await page.locator('.issue').nth(1).waitFor()
    const id = await page.evaluate(() => history.state.recent)
    await page.goto('about:blank')
    await page.goto(homeUrl + '#project=' + id)
    await page.locator('.issue').nth(1).waitFor()
    await page.goto(first)
    await visible('Local project').waitFor()
    await page.click('#notes-tab')
    await page.locator('.issue').nth(1).waitFor()
    assert.equal(await page.locator('.issue img').count(), 3)
    assert.deepEqual(errors, [])
  } finally {
    if (old === undefined) delete process.env.MESHREVIEW_HOME
    else process.env.MESHREVIEW_HOME = old
    await page.close()
    for (const server of servers) {
      server.close()
      server.closeAllConnections()
    }
    await rm(home, { recursive: true, force: true })
  }
}
