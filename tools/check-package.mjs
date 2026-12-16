// Exercise the distributable from an unrelated directory without linking the checkout.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json')))
const work = mkdtempSync(join(tmpdir(), 'meshreview install-'))
const home = join(work, 'pnpm')
const env = { ...process.env, PNPM_HOME: home, MESHREVIEW_HOME: join(work, 'projects') }
mkdirSync(join(home, 'bin'), { recursive: true })
env.PATH = [join(home, 'bin'), home, env.PATH].join(delimiter)

function run(command, args, cwd = work) {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8', timeout: 120000 })
}

async function verifyServer(cli, npmCli) {
  const child = spawn(cli, ['--port', '0'], { cwd: work, env, stdio: ['ignore', 'pipe', 'inherit'] })
  const exit = once(child, 'exit')
  const timer = setTimeout(() => child.kill('SIGKILL'), 30000)
  try {
    const lines = createInterface({ input: child.stdout })
    const { value: line } = await lines[Symbol.asyncIterator]().next()
    const url = line?.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
    assert.ok(url, 'Installed CLI must print a workbench URL')
    const boot = await (await fetch(url + 'boot.json')).json()
    assert.ok(boot.home)
    for (const path of [
      '',
      'app.mjs',
      'src/viewer.mjs',
      'three/three.module.js',
      'sample.glb',
      'sample.json'
    ]) {
      const response = await fetch(url + path)
      assert.equal(response.status, 200, path)
      assert.ok((await response.arrayBuffer()).byteLength, path)
    }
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
  for (const { path } of pack.files) {
    assert.match(
      path,
      /^(?:(?:bin|src|web)\/[\w-]+\.mjs|web\/(?:index\.html|style\.css)|examples\/pocket\/(?:pocket\.glb|parts\.json)|package\.json|README(?:\.en)?\.md|THIRD_PARTY\.md|LICENSE)$/
    )
  }
  for (const path of [
    'LICENSE',
    'THIRD_PARTY.md',
    'README.md',
    'bin/meshreview.mjs',
    'bin/mcp.mjs',
    'src/heat-worker.mjs'
  ]) {
    assert.ok(
      pack.files.some((file) => file.path === path),
      path
    )
  }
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
  run('npm', ['publish', tgz, '--ignore-scripts', '--dry-run', '--tag', channel, '--access', 'public'], root)
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'integrity=' + pack.integrity + '\n')
  console.log('verified tarball', pack.filename, pack.entryCount, 'files', pack.size, 'bytes', pack.integrity)
} finally {
  rmSync(work, { recursive: true, force: true })
}
