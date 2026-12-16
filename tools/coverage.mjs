// Use the same Node test runner as npm test. Check each critical file so a
// well-covered module cannot mask a regression (or a missing coverage record).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const required = ['src/diff.mjs', 'src/heatmap.mjs', 'bin/bridge.mjs', 'bin/mcp.mjs',
  'bin/project-store.mjs', 'bin/workspace.mjs', 'bin/catalog.mjs',
  'web/documents.mjs', 'web/workbench.mjs']
const tmp = mkdtempSync(join(tmpdir(), 'meshreview-coverage-'))
try {
  const report = join(tmp, 'coverage.lcov')
  const files = readdirSync(join(root, 'test')).filter(f => f.endsWith('.test.mjs'))
  const run = spawnSync(process.execPath, [
    '--test', '--experimental-test-coverage',
    '--test-coverage-include=bin/**', '--test-coverage-include=src/**',
    '--test-coverage-include=web/**',
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    '--test-reporter=lcov', '--test-reporter-destination=' + report,
    ...files.map(f => join('test', f))
  ], { cwd:root, stdio:'inherit' })
  if (run.error) throw run.error
  if (run.status !== 0) throw Error('Node tests failed')
  const scores = new Map()
  for (const record of readFileSync(report, 'utf8').split('end_of_record')) {
    const file = /^SF:(.+)$/m.exec(record)?.[1]
    if (!file) continue
    const total = Number(/^BRF:(\d+)$/m.exec(record)?.[1])
    const hit = Number(/^BRH:(\d+)$/m.exec(record)?.[1])
    const path = relative(root, resolve(root, file)).replaceAll('\\', '/')
    if (total > 0 && hit <= total) scores.set(path, 100 * hit / total)
  }
  for (const path of required) {
    const score = scores.get(path)
    console.log(path, 'branches', score === undefined ? 'missing' : score.toFixed(2) + '%')
    if (score === undefined || score < 90) {
      console.error(path, 'requires at least 90% branch coverage')
      process.exitCode = 1
    }
  }
} finally {
  rmSync(tmp, { recursive:true, force:true })
}
