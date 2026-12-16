import assert from 'node:assert/strict'

export async function workbenchRaces(page) {
  await page.click('[data-piece="Glass@1"]')
  await page.evaluate(() => {
    window.readGate = Promise.withResolvers()
    File.prototype.arrayBuffer = () => window.readGate.promise
  })
  await page.click('#open')
  await page.setInputFiles('#glb-file', {
    name: 'broken.glb',
    mimeType: 'model/gltf-binary',
    buffer: Buffer.alloc(0)
  })
  await page.click('#dialog-body .primary')
  const locked = await page.evaluate(
    () => document.getElementById('open').disabled && document.getElementById('side').inert
  )
  await page.evaluate(() => window.readGate.resolve(new ArrayBuffer(0)))
  await page.locator('#modal[open]').waitFor()
  await page.click('#close')
  assert.equal(await page.locator('.part.current').getAttribute('data-piece'), 'Glass@1')
  assert.ok(await page.isEnabled('#open'))

  // Release the obsolete decode while a second draft still owns a pending reference.
  await page.evaluate(() => {
    window.decodes = []
    window.createImageBitmap = () => {
      const gate = Promise.withResolvers()
      window.decodes.push(gate)
      return gate.promise
    }
  })
  const attach = async () => {
    await page.click('#whole')
    await page.setInputFiles('#reference', {
      name: 'test.png',
      mimeType: 'image/png',
      buffer: Buffer.alloc(1)
    })
  }
  await attach()
  await page.click('#cancel')
  await page.click('#parts-tab')
  await attach()
  await page.evaluate(() => window.decodes[0].reject(new Error('obsolete')))
  const pending = await page.isDisabled('#save')
  const quiet = await page.isHidden('#toast')
  await page.evaluate(() => window.decodes[1].reject(new Error('current')))
  await page.locator('#save:enabled').waitFor()
  await page.locator('#toast').waitFor()
  await page.click('#cancel')
  await page.reload()
  await page.locator('[data-piece="Glass@1"]').waitFor()
  assert.deepEqual({ locked, pending, quiet }, { locked: true, pending: true, quiet: true })
}
