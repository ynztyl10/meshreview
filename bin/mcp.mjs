import { textFor } from './messages.mjs'
import { failure } from '../src/errors.mjs'
import { diagnostic } from './diagnostics.mjs'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createReviewSession, exceedsLength } from './bridge.mjs'

const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const serverInfo = { name, version }
const capabilities = { tools: {} }
const instructions = textFor('instructions')
const modern = '2026-07-28'
const legacy = ['2025-11-25', '2025-06-18']
const supportedVersions = [modern, ...legacy]
const ns = 'io.modelcontextprotocol/'
const cache = { ttlMs: 0, cacheScope: 'private' }

function tool(name, description, properties = {}, required = Object.keys(properties), readOnlyHint = true) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, openWorldHint: false } }
}

const id = { type: 'string', minLength: 1, description: textFor('id') }
const submission = { type: 'string', minLength: 1, description: textFor('submission') }
const tools = [
  tool('open_workbench', textFor('open')),
  tool('list_issues', textFor('list')),
  tool('get_issue', textFor('get'), {
    id, images: { type: 'boolean', default: false }
  }, ['id']),
  tool('wait_for_changes', textFor('wait'), {
    cursor: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    timeoutMs: { type: 'integer', minimum: 100, maximum: 30000, default: 25000 }
  }, ['cursor']),
  tool('reply_issue', textFor('reply'), {
    id, submission, text: { type: 'string', minLength: 1, maxLength: 4000 }
  }, ['id', 'submission', 'text'], false),
  tool('publish_revision', textFor('publish'), {
    id, submission, file: { type: 'string', minLength: 1, description: textFor('file') }
  }, ['id', 'submission', 'file'], false)
]

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const clientInfo = value => record(value) && typeof value.name === 'string' && typeof value.version === 'string'

// The six input schemas use only flat strings, integers and booleans.
function validate({ required, properties }, args) {
  for (const key of required) if (!Object.hasOwn(args, key)) throw failure('MISSING_ARGUMENT', key)
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key)) throw failure('UNKNOWN_ARGUMENT', key)
    const rule = properties[key]
    if (rule.type === 'integer') {
      if (!Number.isSafeInteger(value) || value < rule.minimum || value > rule.maximum)
        throw failure('ARGUMENT_RANGE', key, rule.minimum, rule.maximum)
    } else if (typeof value !== rule.type) throw failure('ARGUMENT_TYPE', key, rule.type)
    else if (rule.type === 'string' && (!value.trim() || value.includes('\0') || exceedsLength(value, rule.maxLength ?? Infinity)))
      throw failure('ARGUMENT_STRING', key)
  }
}

const text = data => ({ type: 'text', text: JSON.stringify(data) })
async function invoke(session, tool, args, signal) {
  try {
    validate(tool.inputSchema, args)
    const { data, images = [] } = await session.call(tool.name, args, signal)
    return { content: [text(data), ...images.map(({ data, mimeType }) => ({ type: 'image', data, mimeType }))] }
  } catch (error) {
    return { isError: true, content: [text(diagnostic(error))] }
  }
}

/** @param {import('./bridge.mjs').SessionOptions} [options] */
export async function runMcp({ file, parts, port, root, project, automatic } = {}) {
  const session = await createReviewSession({ file, parts, port, root, project, automatic })
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
  const output = process.stdout
  const pending = new Map()
  let state = 'new', drain, broken = false
  function stop() {
    broken = true
    input.close()
    for (const { controller } of pending.values()) controller.abort()
  }
  function send(message) {
    if (!broken && !output.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')) {
      drain ??= once(output, 'drain').then(() => { drain = null }, stop)
    }
  }

  // After stdin EOF, let a pipeline drain as long as the reader makes progress.
  // Socket timeouts track a partially written attachment. Other streams have
  // no such progress signal. Node keeps stalled stdio writes alive even after
  // destroy(), so only the standalone transport's idle shutdown forces exit.
  async function flush() {
    if (broken || !output.writableLength) return
    const stalled = () => process.exit(0)
    let timer
    if (output.setTimeout) output.setTimeout(450, stalled)
    else timer = setTimeout(stalled, 1000).unref()
    // A write below the high-water mark has no corresponding drain event.
    await (drain ?? new Promise(resolve => output.write('', resolve)))
    if (timer) clearTimeout(timer)
    else output.setTimeout(0).off('timeout', stalled)
  }

  const fail = (id, code, message, data) => send({ id, error: { code, message, data } })

  function dispatch(line) {
    let message
    try { message = JSON.parse(line) } catch { return fail(null, -32700, textFor('parse')) }
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return fail(null, -32600, textFor('request'))
    const { id, method, params = {} } = message
    if (id === undefined) {
      if (!record(params)) return
      if (method === 'notifications/initialized' && state === 'initializing') state = 'ready'
      if (method === 'notifications/cancelled' && (params.reason === undefined || typeof params.reason === 'string'))
        pending.get(params.requestId)?.controller.abort()
      return
    }
    if ((typeof id !== 'string' && !Number.isSafeInteger(id)) || pending.has(id))
      return fail(null, -32600, textFor('duplicate'))
    const invalid = reason => fail(id, -32602, reason)
    if (!record(params) || (params._meta !== undefined && !record(params._meta))) return invalid(textFor('params'))

    // New clients declare their version per request. Only the handshake uses connection state.
    const meta = params._meta
    const requested = meta?.[ns + 'protocolVersion']
    const stateless = requested !== undefined || meta?.[ns + 'clientCapabilities'] !== undefined || method === 'server/discover'
    const done = result => send({ id, result: stateless
      ? { resultType: 'complete', _meta: { [ns + 'serverInfo']: serverInfo }, ...result } : result })
    if (stateless) {
      if (typeof requested !== 'string' || !record(meta[ns + 'clientCapabilities'])) return invalid(textFor('metadata'))
      if (meta[ns + 'clientInfo'] !== undefined && !clientInfo(meta[ns + 'clientInfo'])) return invalid(textFor('client'))
      if (requested !== modern) return fail(id, -32022, textFor('version'), { supported: supportedVersions, requested })
      if (method === 'server/discover') return done({ supportedVersions, capabilities, instructions, ...cache })
    } else if (method === 'initialize') {
      if (state !== 'new') return fail(id, -32600, textFor('initialized'))
      if (typeof params.protocolVersion !== 'string' || !record(params.capabilities) || !clientInfo(params.clientInfo))
        return invalid(textFor('initialize'))
      state = 'initializing'
      const protocolVersion = legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0]
      return done({ protocolVersion, serverInfo, capabilities, instructions })
    }
    if (method === 'ping') return done({})
    if (!stateless && state !== 'ready') return invalid(textFor('handshake'))
    if (method === 'tools/list') {
      if (params.cursor !== undefined) return invalid(textFor('cursor'))
      return done(stateless ? { tools, ...cache } : { tools })
    }
    if (method !== 'tools/call') return fail(id, -32601, textFor('method'))
    const tool = tools.find(t => t.name === params.name)
    const { arguments: args = {} } = params
    if (!tool || !record(args)) return invalid(textFor('tool'))
    if (pending.size >= 16) return done({ isError: true, content: [text(diagnostic(failure('REQUEST_LIMIT')))] })

    // Keep reading cancellation and EOF while tool calls wait for pipe capacity.
    const controller = new AbortController()
    async function run() {
      if (drain) await drain
      if (controller.signal.aborted) return
      const result = await invoke(session, tool, args, controller.signal)
      if (!controller.signal.aborted) done(result)
    }
    const task = run().finally(() => pending.delete(id))
    pending.set(id, { controller, task, poll: tool.name === 'wait_for_changes' })
  }

  output.once('error', stop)
  try {
    for await (const line of input) {
      if (broken) break
      dispatch(line)
    }
  } finally {
    for (const { controller, poll } of pending.values()) if (poll) controller.abort()
    await session.stopListening()
    // A queued tool may be waiting for an earlier response to drain.
    await flush()
    await Promise.all([...pending.values()].map(({ task }) => task))
    await session.close()
    await flush()
    output.off('error', stop)
  }
}
