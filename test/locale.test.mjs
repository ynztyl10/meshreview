import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { languageOf, message } from '../src/locale.mjs'
import { messages as web } from '../web/messages.mjs'
import { messages as cli } from '../bin/messages.mjs'
import { messages as report } from '../src/report.mjs'
import { errorPayload, failure } from '../src/errors.mjs'

test('language negotiation accepts regional tags, skips malformed preferences and defaults to Chinese', () => {
  assert.equal(languageOf('en-us', 'zh'), 'en')
  assert.equal(languageOf('zh_Hans_CN', 'en'), 'zh')
  assert.equal(languageOf(null, 'invalid tag', 'fr', 'EN_GB'), 'en')
  assert.equal(languageOf('constructor', 'enough', 'en-', 'ja'), 'zh')
  assert.equal(errorPayload(failure('CLI_USAGE'), 'en-US').error, 'Invalid command arguments.')
  assert.equal(message(web.exportTitle, 'en', { count: 1 }), 'Export 1 note')
  assert.equal(message(web.exportTitle, 'en', { count: 0 }), 'Export 0 notes')
  assert.equal(message(web.exportTitle, 'en', { count: 3 }), 'Export 3 notes')
  assert.equal(message(web.compareHelp, 'en', { name: 'test$&{name}' }).includes('test$&{name}'), true)
})

test('diagnostics translate input roles and types without changing protocol arguments', () => {
  const error = failure('INPUT_READ_FAILED', 'baseModel', 'open', 'ENOENT')
  assert.match(errorPayload(error, 'en').error, /the original model/)
  assert.match(errorPayload(error, 'zh').error, /原始模型/)
  assert.deepEqual(errorPayload(error, 'en').args, ['baseModel', 'open', 'ENOENT'])
  assert.match(errorPayload(failure('ARGUMENT_TYPE', 'images', 'boolean')).error, /布尔值/)
})

test('all localized templates supply matching placeholders in every language and plural form', () => {
  const fields = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
  for (const dictionary of [web, cli, report]) {
    for (const [key, item] of Object.entries(dictionary)) {
      assert.ok(item.zh.trim(), key)
      if (key !== 'agentReply') assert.match(item.zh, /\p{Script=Han}/u, key)
      for (const text of [item.en].flat()) {
        assert.ok(text.trim(), key)
        assert.doesNotMatch(text, /\p{Script=Han}/u, key)
        assert.deepEqual(fields(text), fields(item.zh), key)
      }
    }
  }
})

test('template bindings and inline translations resolve to existing keys', async () => {
  for (const file of [
    'index.html',
    'app.mjs',
    'compare.mjs',
    'heat.mjs',
    'dialog.mjs',
    'agent.mjs',
    'language.mjs'
  ]) {
    const src = await readFile(new URL('../web/' + file, import.meta.url), 'utf8')
    for (const [, bindings] of src.matchAll(/data-i18n="([^"]+)"/g)) {
      for (const binding of bindings.split(' ')) assert.ok(Object.hasOwn(web, binding.split(':')[0]), binding)
    }
    for (const [, key] of src.matchAll(/\bt\('([^']+)'/g)) assert.ok(Object.hasOwn(web, key), key)
    if (file.endsWith('.mjs')) assert.doesNotMatch(src, /\p{Script=Han}/u, file)
  }
})

function run(lang, args, input = '') {
  return spawnSync(process.execPath, ['bin/meshreview.mjs', ...args], {
    input,
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, MESHREVIEW_LANG: lang }
  })
}

test('CLI help and native option errors use the selected locale and preserve error codes', () => {
  for (const lang of ['zh-CN', 'en_US']) {
    const help = run(lang, ['--help'])
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /MESHREVIEW_LANG/)
    assert.equal(/\p{Script=Han}/u.test(help.stdout), lang === 'zh-CN')
    for (const args of [['--unknown'], ['--port']]) {
      const result = run(lang, args)
      assert.equal(result.status, 1)
      const payload = JSON.parse(result.stderr)
      assert.match(payload.code, /^ERR_PARSE_ARGS_/)
      assert.equal(/\p{Script=Han}/u.test(payload.error), lang === 'zh-CN')
    }
  }
})

test('MCP translates instructions, tool descriptions and errors without changing the protocol', () => {
  const requests =
    [
      {
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'qa', version: '1' } }
      },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/list' },
      { id: 3, method: 'tools/call', params: { name: 'get_issue', arguments: {} } },
      { id: 4, method: 'unknown' }
    ]
      .map((r) => JSON.stringify({ jsonrpc: '2.0', ...r }))
      .join('\n') + '\n'
  const results = ['en-GB', 'zh-CN'].map((lang) => {
    const child = run(lang, ['mcp'], requests)
    assert.equal(child.status, 0, child.stderr)
    const byId = new Map(
      child.stdout
        .trim()
        .split('\n')
        .map((line) => {
          const msg = JSON.parse(line)
          return [msg.id, msg]
        })
    )
    const tools = byId.get(2).result.tools
    assert.equal(tools.length, 6)
    const failure = JSON.parse(byId.get(3).result.content[0].text)
    assert.equal(failure.code, 'MISSING_ARGUMENT')
    assert.equal(byId.get(4).error.code, -32601)
    for (const value of [
      byId.get(1).result.instructions,
      ...tools.flatMap((t) => [
        t.description,
        ...Object.values(t.inputSchema.properties)
          .map((p) => p.description)
          .filter(Boolean)
      ]),
      failure.error,
      byId.get(4).error.message
    ]) {
      assert.equal(/\p{Script=Han}/u.test(value), lang === 'zh-CN', value)
    }
    return JSON.parse(JSON.stringify(tools, (k, v) => (k === 'description' ? undefined : v)))
  })
  assert.deepEqual(...results)
})
