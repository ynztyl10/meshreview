import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'three/addons/libs/fflate.module.js'

export async function checkLanguages(browser, url) {
  const page = await browser.newPage({
    locale: 'en-GB',
    viewport: { width: 1390, height: 862 },
    acceptDownloads: true
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(20000)
  const lang = (locale) => page.selectOption('#language', locale)
  const visible = (label) =>
    page.getByText(label, { exact: true }).filter({ visible: true }).first().waitFor()
  const click = (label) => page.getByText(label, { exact: true }).filter({ visible: true }).first().click()
  const english = async () => {
    const text = await page.evaluate(() =>
      [
        document.title,
        document.body.innerText.replace('中文', ''),
        ...[...document.querySelectorAll('[aria-label],[placeholder],[title],[alt]')].flatMap((el) =>
          ['aria-label', 'placeholder', 'title', 'alt'].map((key) => el.getAttribute(key))
        )
      ].join(' ')
    )
    assert.doesNotMatch(text, /\p{Script=Han}/u)
  }
  try {
    await page.goto(url)
    await visible('Lens glass')
    await english()
    await page.click('#help')
    await visible('Using MeshReview')
    await english()
    await page.click('#close')
    await page.click('#open')
    await visible('Open a local model')
    await english()
    await page.click('#close')
    await page.click('[data-piece="Glass@1"]')
    await page.click('#whole')
    await page.click('#save')
    await visible('Enter a note of 1 to 4000 characters.')
    await page.fill('#note', 'Keep {count} $&')
    await page.check('#allow-list input[value="Ring@1"]')
    await page.setInputFiles('#reference', {
      name: 'ref.png',
      mimeType: 'image/png',
      buffer: await page.locator('canvas').screenshot()
    })
    await page.locator('#ref-image').waitFor()
    await english()
    await lang('zh')
    await visible('保存批注')
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN')
    assert.equal(await page.inputValue('#note'), 'Keep {count} $&')
    assert.ok(await page.isChecked('#allow-list input[value="Ring@1"]'))
    await lang('en')
    await page.locator('#ref-image').waitFor()
    await page.click('#save')
    await visible('Editable parts: Ring@1')
    assert.equal(await page.locator('.issue img').count(), 2)
    const report = async (label) => {
      await page.click('#export')
      await visible('Export 1 note')
      const pending = page.waitForEvent('download')
      await click(label)
      const download = await pending
      const expected =
        label === 'Legacy ZIP' ? /^meshreview-[a-f0-9]{8}\.zip$/ : /^meshreview-[a-f0-9]{8}-en\.zip$/
      assert.match(download.suggestedFilename(), expected)
      return unzipSync(await readFile(await download.path()))
    }
    const en = await report('Download ZIP')
    const zh = await report('Legacy ZIP')
    const md = (data) => new TextDecoder().decode(data['README.md'])
    assert.match(md(en), /MeshReview change request/)
    assert.match(md(en), /Keep \{count\} \$&/)
    assert.match(md(zh), /MeshReview 修改单/)
    assert.deepEqual(en['review.json'], zh['review.json'])
    await page.click('#compare')
    await click('Also change the ring')
    await visible('Outer ring Ring@1 · Material · Out of scope')
    await english()
    await click('3D heatmap')
    await page.locator('.heat-max').waitFor()
    await english()
    await page.click('#close')
    await lang('zh')
    await page.goto(url)
    await visible('镜片')
    await page.goto(url + '?lang=en-US')
    await visible('Lens glass')
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.isVisible('#language'))
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 390)
    await page.click('#notes-tab')
    await visible('Keep {count} $&')
    // A startup error remains actionable when the user changes language.
    await page.route('**/model.glb', (route) => route.fulfill({ status: 200, body: Buffer.alloc(0) }))
    await page.reload()
    const busy = page.locator('#busy')
    await busy.filter({ hasText: 'Select a complete GLB 2.0 file.' }).waitFor()
    await lang('zh')
    assert.equal(await busy.innerText(), '请选择完整的 GLB 2.0 文件')
    await lang('en')
    assert.equal(await busy.innerText(), 'Select a complete GLB 2.0 file.')
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
