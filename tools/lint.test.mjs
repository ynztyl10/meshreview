import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'
import { fileURLToPath } from 'node:url'

const engine = new ESLint({
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  overrideConfigFile: 'tools/eslint.config.mjs'
})
async function messages(source) {
  const [result] = await engine.lintText(source, { filePath: 'web/example.mjs' })
  return result.messages.map((m) => m.ruleId)
}
test('diagnostic rule follows imports and statically known codes', async () => {
  const prelude = "import {failure as fail} from '/src/errors.mjs';"
  for (const source of [
    "fail('TYPO')",
    "const code='TYPO';fail(code)",
    "fail('MISSING_ARGUMENT')",
    "fail('UNKNOWN_TOOL', 'extra')",
    "fail('MANIFEST_MISSING', 'wrong type')",
    "import * as errors from '../src/errors.mjs'; errors.failure('TYPO')"
  ]) {
    const code = source.startsWith('import') ? source : prelude + source
    assert.deepEqual(await messages(code), ['meshreview/known-diagnostic'], source)
  }
  assert.deepEqual(await messages(prelude + "fail('MISSING_ARGUMENT','key')"), [])
  assert.deepEqual(await messages("function check(ok,msg){return [ok,msg]} check(true,'heading')"), [])
  assert.deepEqual(await messages("import {failure} from './other.mjs'; failure('local')"), [])
  assert.deepEqual(
    await messages(prelude + "fail('UNKNOWN_TOOL'); function run(fail){fail('local')} run(console.log)"),
    []
  )
})
test('the browser does not inherit Node globals', async () => {
  assert.deepEqual(await messages('console.log(process.versions.node, document.title)'), ['no-undef'])
})
