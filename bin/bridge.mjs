// One loopback workbench per MCP transport. Nothing here is mounted by normal start.
import { failure } from '../src/errors.mjs'
import { diagnostic, readInput } from './diagnostics.mjs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { constants, open, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { contentDigest, importZip } from '../src/archive.mjs'
import { inspectRevision } from '../src/revision.mjs'
import { inspectModel, parseManifest } from '../src/model.mjs'
import { createServer, demo } from '../src/server.mjs'

const maxZip = 128 * 1024 ** 2, maxRevisions = 512 * 1024 ** 2
const now = () => new Date().toISOString()

// JSON Schema maxLength counts Unicode code points. Only allocate for ambiguous lengths.
export const exceedsLength = (text, limit) => text.length > limit && (text.length > 2 * limit || [...text].length > limit)

async function receiveZip(req, model) {
  // Count actual bytes, including requests with no Content-Length.
  let size = 0
  const hash = createHash('sha256'), chunks = []
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length
    if (size > maxZip) throw failure('ZIP_TOO_LARGE')
    hash.update(chunk)
    chunks.push(chunk)
  }
  const content = await importZip(new Blob(chunks), model)
  const contentSha256 = await contentDigest(content.review, content.images)
  return { ...content, submission:randomUUID(), zipSha256:hash.digest('hex'), contentSha256 }
}

async function readRevision(root, file, capacity, signal) {
  if (path.win32.isAbsolute(file) || /[:\0]/.test(file) ||
      file.split(/[\\/]/).includes('..') || path.extname(file).toLowerCase() !== '.glb') {
    throw failure('REVISION_PATH')
  }
  // Resolve links before opening. Check the opened file against the resolved
  // in-root path, then compare and serve only the bytes from that descriptor.
  const resolved = await realpath(path.join(root, file))
  const relative = path.relative(root, resolved)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      path.extname(resolved).toLowerCase() !== '.glb') throw failure('REVISION_OUTSIDE_ROOT')
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = await handle.stat()
    const current = await stat(resolved)
    if (!opened.isFile() || opened.dev !== current.dev || opened.ino !== current.ino ||
        await realpath(resolved) !== resolved) throw failure('REVISION_CHANGED_PATH')
    if (opened.size > capacity) throw failure('REVISION_CAPACITY')
    const bytes = await handle.readFile({signal})
    if (bytes.length !== opened.size) throw failure('REVISION_CHANGED_FILE')
    return bytes
  } finally { await handle.close() }
}

/**
 * @typedef {{file?: string, parts?: string, port?: number, root?: string}} SessionOptions
 * @typedef {{id?:string, cursor?:number, timeoutMs?:number, submission?:string, images?:boolean, text?:string, file?:string}} ToolArguments
 * @param {SessionOptions} [options]
 */
export async function createReviewSession({file, parts, port = 0, root} = {}) {
  if (file === '' || parts === '' || (parts && !file)) throw failure('INVALID_MODEL_PATH')
  if (root !== undefined) {
    if (typeof root !== 'string' || !root.trim()) throw failure('INVALID_ROOT')
    root = await realpath(root)
    if (!(await stat(root)).isDirectory()) throw failure('INVALID_ROOT')
  }
  const source = file ?? demo.file
  const modelBytes = await readInput('baseModel', () => readFile(source))
  const partsBytes = !file || parts ? await readInput('manifest', () => readFile(parts ?? demo.parts)) : null
  const manifest = partsBytes ? parseManifest(new TextDecoder().decode(partsBytes)) : null
  const name = path.basename(source)
  const model = { ...await inspectModel(modelBytes, manifest), name }
  const { modelSha256, manifestSha256 } = model
  const canPublish = !!root && model.explicit
  const boot = {token:randomBytes(32).toString('hex'), modelSha256, manifestSha256, canPublish}
  let cursor = 0, batch = null, closed = false, receiving = false, publishing = false
  const replies = [], revisions = new Map(), waiters = new Set()
  const checkpoint = () => ({cursor, submission:batch?.submission ?? null})
  const issues = () => batch?.review.issues ?? []
  const state = () => ({
    ...checkpoint(), zipSha256:batch?.zipSha256 ?? null, ids:issues().map(i => i.id),
    replies, revisions:[...revisions.values()].map(item => item.revision)
  })
  // Keep the MCP list_issues result and the raw archive checksum unchanged.
  const browserState = () => ({ ...state(), contentSha256:batch?.contentSha256 ?? null })
  function notify() {
    cursor++
    for (const wake of waiters) wake()
  }
  function active(signal) {
    signal?.throwIfAborted()
    if (closed) throw failure('SESSION_CLOSED')
  }
  function current(submission, signal) {
    active(signal)
    if (!batch || submission !== batch.submission) throw failure('STALE_SUBMISSION')
  }

  async function handle(req, res) {
    const json = (code, value) => {
      res.writeHead(code, {'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(value))
    }
    const reject = (status, code) => json(status, diagnostic(failure(code)))
    if (req.method === 'POST' && req.url === '/agent/issues') {
      if (req.headers['content-type'] !== 'application/zip') return reject(415, 'ZIP_REQUIRED')
      if (Number(req.headers['content-length']) > maxZip) return reject(413, 'ZIP_TOO_LARGE')
      if (receiving) return reject(409, 'UPLOAD_BUSY')
      const stale = () => req.headers['x-meshreview-cursor'] !== String(cursor)
      const conflict = () => reject(409, 'STALE_CURSOR')
      if (stale()) return conflict()
      receiving = true
      try {
        const next = await receiveZip(req, model)
        if (closed || res.destroyed) return
        // A reply or revision may have arrived during validation.
        if (stale()) return conflict()
        batch = next
        replies.length = 0
        revisions.clear()
        notify()
        return json(200, browserState())
      } catch (error) {
        req.resume()
        if (!res.destroyed) return json(400, diagnostic(error))
      } finally { receiving = false }
      return
    }
    if (req.method !== 'GET') return reject(405, 'METHOD_NOT_ALLOWED')
    if (req.url === '/agent/state') return json(200, browserState())
    for (const {revision, bytes} of revisions.values()) {
      if (req.url !== revision.url && req.url !== '/agent/revision/' + revision.id + '.glb') continue
      res.writeHead(200, {'Content-Type':'model/gltf-binary', 'Content-Length':bytes.length})
      return res.end(bytes)
    }
    reject(404, 'RESOURCE_NOT_FOUND')
  }

  /** @param {ToolArguments} args @param {AbortSignal} [signal] */
  async function wait({cursor:after, timeoutMs = 25000}, signal) {
    if (after === undefined || !Number.isSafeInteger(after) || after < 0 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
      throw failure('INVALID_WAIT')
    }
    if (cursor === after) await new Promise(resolve => {
      function wake() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', wake)
        waiters.delete(wake)
        resolve(undefined)
      }
      const timer = setTimeout(wake, timeoutMs)
      waiters.add(wake)
      signal?.addEventListener('abort', wake, {once:true})
    })
    active(signal)
    return { ...checkpoint(), changed:cursor !== after }
  }

  /** @param {{id:string, allowedIds:string[]}} issue @param {ToolArguments} args @param {AbortSignal} [signal] */
  async function publish(issue, {file, submission}, signal) {
    if (!root) throw failure('ROOT_REQUIRED')
    if (!issue.allowedIds.length) throw failure('ISSUE_READ_ONLY')
    if (publishing) throw failure('PUBLISH_BUSY')
    if (typeof file !== 'string') throw failure('REVISION_PATH')
    publishing = true
    try {
      const {id} = issue
      let capacity = maxRevisions
      for (const [key, item] of revisions) if (key !== id) capacity -= item.bytes.length
      const bytes = await readRevision(root, file, capacity, signal).catch(error => {
        // Node filesystem errors include machine-specific absolute paths.
        if (error.syscall || error.path) throw failure('REVISION_UNREADABLE')
        throw error
      })
      const { after: revised, diff } = await inspectRevision(model, manifest, bytes, issue.allowedIds)
      current(submission, signal)
      if (!diff.ok) {
        const { code, error: reason } = diagnostic(failure('REVISION_REJECTED'))
        return { ...checkpoint(), published:false, diff, code, reason }
      }
      const modelSha256 = revised.modelSha256
      const revision = { id, name:path.basename(file), modelSha256, createdAt:now(), diff,
        url:'/agent/revision/' + id + '.glb?sha256=' + modelSha256 }
      revisions.set(id, {revision, bytes})
      notify()
      return { ...checkpoint(), published:true, diff, revision }
    } finally { publishing = false }
  }

  /** @param {string} tool @param {ToolArguments} [args] @param {AbortSignal} [signal] */
  async function call(tool, args = {}, signal) {
    active(signal)
    if (tool === 'open_workbench') return {data:{ ...checkpoint(), url, name, count:model.parts.length,
      mode:model.explicit ? 'parts' : 'nodes', sample:!file, modelSha256, manifestSha256, canPublish }}
    if (tool === 'wait_for_changes') return {data:await wait(args, signal)}
    if (tool === 'list_issues') {
      const list = issues().map(({id,note,allowedIds,selectedId,hit,updatedAt,reference}) =>
        ({id,note,allowedIds,selectedId,hit,updatedAt,readOnly:!allowedIds.length,hasReference:!!reference}))
      return {data:structuredClone({ ...state(), issues:list })}
    }
    if (!['get_issue','reply_issue','publish_revision'].includes(tool)) throw failure('UNKNOWN_TOOL')
    if (tool !== 'get_issue') current(args.submission, signal)
    const issue = issues().find(item => item.id === args.id)
    if (!issue) throw failure('ISSUE_NOT_FOUND')
    const {id} = issue
    if (tool === 'get_issue') {
      const {submission, review, images} = batch
      const result = {}
      if (args.images !== undefined && typeof args.images !== 'boolean') throw failure('INVALID_IMAGES_FLAG')
      if (args.images) {
        result.images = []
        for (const key of [issue.image, issue.reference].filter(Boolean)) {
          const bytes = await images.get(key).arrayBuffer()
          result.images.push({data:Buffer.from(bytes).toString('base64'), mimeType:'image/png'})
        }
        current(submission, signal)
      }
      const visible = state()
      result.data = structuredClone({ ...checkpoint(), issue:{...issue, readOnly:!issue.allowedIds.length},
        model:review.model, replies:visible.replies.filter(r => r.id === id),
        revisions:visible.revisions.filter(r => r.id === id) })
      return result
    }
    if (tool === 'reply_issue') {
      const {text} = args
      if (typeof text !== 'string' || !text.trim() || text.includes('\0') || exceedsLength(text, 4000)) {
        throw failure('INVALID_REPLY')
      }
      if (replies.length >= 1000) throw failure('REPLY_LIMIT')
      const reply = {id, text:text.trim(), createdAt:now()}
      replies.push(reply)
      notify()
      return {data:{ ...checkpoint(), reply:{...reply} }}
    }
    return {data:structuredClone(await publish(issue, args, signal))}
  }

  const server = createServer({file, parts, agent:{boot, modelBytes, partsBytes, handle}})
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const address = /** @type {import('node:net').AddressInfo} */ (server.address())
  const url = 'http://127.0.0.1:' + address.port + '/'
  // Stop browser access at EOF, even if the transport is still flushing replies.
  let stopped
  function stopListening() {
    if (!stopped) {
      stopped = once(server, 'close')
      server.close()
      server.closeAllConnections()
    }
    return stopped
  }
  async function close() {
    if (closed) return
    closed = true
    batch = null
    replies.length = 0
    revisions.clear()
    for (const wake of waiters) wake()
    await stopListening()
  }
  return {url, call, stopListening, close}
}
