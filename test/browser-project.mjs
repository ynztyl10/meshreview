import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demo } from '../src/server.mjs'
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
