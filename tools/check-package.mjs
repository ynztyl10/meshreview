// Exercise the distributable from an unrelated directory without linking the checkout.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
const { chromium } = createRequire(join(root, 'test/package.json'))('playwright')
const work = mkdtempSync(join(tmpdir(), 'meshreview install-'))
const home = join(work, 'pnpm')
const env = { ...process.env, PNPM_HOME: home, MESHREVIEW_HOME: join(work, 'projects') }
mkdirSync(join(home, 'bin'), { recursive: true })
env.PATH = [join(home, 'bin'), home, env.PATH].join(delimiter)

function run(command, args, cwd = work) {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8', timeout: 120000 })
}

async function checkReview(url, modelUrl) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
  })
  try {
    const page = await browser.newPage({ locale: 'en-US' })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(response.url())
    })
    await page.goto(url + '?lang=en')
    assert.deepEqual(errors, [])
    await page.locator('#home-open').waitFor()
    await page.click('#home-sample')
    await page.locator('[data-piece="Glass@1"]').waitFor()
    await page.goto(modelUrl)
    await page.locator('[data-piece="Glass@1"]').waitFor()
    await page.click('#notes-tab')
    await page.setInputFiles('#archive', {
      name: 'legacy.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(readFileSync(join(root, 'test/fixtures/report-v1-en.zip.b64'), 'utf8'), 'base64')
    })
    await page.getByText('Edit', { exact: true }).last().click()
    await page.fill('#note', 'Saved from installed CLI')
    await page.click('#save')
    const saved = page.locator('.preview').filter({ hasText: 'Saved from installed CLI' })
    await saved.waitFor()
    await page.goto(url + '?lang=en')
    assert.deepEqual(errors, [])
    await page.click('#home-resume')
    await saved.waitFor()
    assert.equal(await page.locator('.issue img').count(), 3)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

async function verifyServer(cli, npmCli) {
  const child = spawn(cli, ['--port', '0'], { cwd: work, env, stdio: ['ignore', 'pipe', 'inherit'] })
  const exit = once(child, 'exit')
  const timer = setTimeout(() => child.kill('SIGKILL'), 120000)
  try {
    const lines = createInterface({ input: child.stdout })
    const { value: line } = await lines[Symbol.asyncIterator]().next()
    const url = line?.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
    assert.ok(url, 'Installed CLI must print a workbench URL')
    const boot = await (await fetch(url + 'boot.json')).json()
    assert.ok(boot.home)
    const opened = JSON.parse(
      run(npmCli, [
        'open',
        join(root, 'examples/pocket/pocket.glb'),
        '--parts',
        join(root, 'examples/pocket/parts.json')
      ])
    )
    assert.equal(opened.mode, 'parts')
    assert.ok(opened.url.startsWith(url + '#project='))
    const list = await fetch(url + 'recent/list', { headers: { 'X-MeshReview-Token': boot.recent.token } })
    assert.equal((await list.json())[0].id, opened.url.split('=')[1])
    await checkReview(url, opened.url)
  } finally {
    child.kill()
    await exit
    clearTimeout(timer)
  }
}

try {
  const [pack] = JSON.parse(
    run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work], root)
  )
  assert.equal(pack.name, 'meshreview')
  assert.equal(pack.version, pkg.version)
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.publishConfig.access, 'public')
  assert.equal(pkg.publishConfig.registry, 'https://registry.npmjs.org/')
  const channel = /^\d+\.\d+\.\d+-alpha\.\d+$/.test(pkg.version) ? 'alpha' : 'latest'
  if (channel === 'latest') assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.publishConfig.tag, channel)
  const paths = pack.files.map((file) => file.path).sort()
  assert.deepEqual(paths, ['package.json', 'README.md', ...pkg.files].sort())
  for (const required of ['LICENSE', 'THIRD_PARTY.md', 'bin/mcp.mjs', 'src/heat-worker.mjs']) {
    assert.ok(paths.includes(required), required)
  }
  if (existsSync(join(root, '.git'))) run('git', ['ls-files', '--error-unmatch', '--', ...paths], root)
  const tgz = join(work, pack.filename)
  const prefix = join(work, 'npm')
  run('npm', ['install', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', tgz])
  run('pnpm', ['add', '--global', '--ignore-scripts', tgz])
  const npmCli = join(prefix, 'bin/meshreview')
  const pnpmCli = join(home, 'bin/meshreview')
  for (const [command, ...args] of [[npmCli], [pnpmCli], ['pnpm', 'dlx', tgz]]) {
    const status = JSON.parse(run(command, [...args, 'doctor']))
    assert.equal(status.ok, true)
    assert.equal(status.version, pack.version)
    assert.equal(status.three, pkg.dependencies.three)
  }
  await verifyServer(pnpmCli, npmCli)
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'integrity=' + pack.integrity + '\n')
  console.log('verified tarball', pack.filename, pack.entryCount, 'files', pack.size, 'bytes', pack.integrity)
} finally {
  rmSync(work, { recursive: true, force: true })
}
