// One loopback workbench per MCP transport. Nothing here is mounted by normal start.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { constants, open, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { importZip } from '../src/archive.mjs'
import { compareModels } from '../src/diff.mjs'
import { inspectModel } from '../src/model.mjs'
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
    if (size > maxZip) throw Error('修改包超过 128 MiB')
    hash.update(chunk)
    chunks.push(chunk)
  }
  const content = await importZip(new Blob(chunks), model)
  return { ...content, submission:randomUUID(), zipSha256:hash.digest('hex') }
}

async function readRevision(root, file, capacity, signal) {
  if (typeof file !== 'string' || path.win32.isAbsolute(file) || /[:\0]/.test(file) ||
      file.split(/[\\/]/).includes('..') || path.extname(file).toLowerCase() !== '.glb') {
    throw Error('修订文件需要是 --root 内的相对 .glb 路径')
  }
  // Resolve links before opening. Check the opened file against the resolved
  // in-root path, then compare and serve only the bytes from that descriptor.
  const resolved = await realpath(path.join(root, file))
  const relative = path.relative(root, resolved)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ||
      path.extname(resolved).toLowerCase() !== '.glb') throw Error('修订文件超出 --root 范围')
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = await handle.stat()
    const current = await stat(resolved)
    if (!opened.isFile() || opened.dev !== current.dev || opened.ino !== current.ino ||
        await realpath(resolved) !== resolved) throw Error('文件无效或路径已变化')
    if (opened.size > capacity) throw Error('本批修订文件合计上限 512 MiB')
    const bytes = await handle.readFile({signal})
    if (bytes.length !== opened.size) throw Error('文件正在变化，请完成导出后再发布')
    return bytes
  } finally { await handle.close() }
}

export async function createReviewSession({file, parts, port = 0, root} = {}) {
  if (file === '' || parts === '' || (parts && !file)) throw Error('请指定有效的模型和清单路径')
  if (root !== undefined) {
    if (typeof root !== 'string' || !root.trim()) throw Error('--root 需要指定目录')
    root = await realpath(root)
    if (!(await stat(root)).isDirectory()) throw Error('--root 需要指定目录')
  }
  const source = file ?? demo.file
  const modelBytes = await readFile(source)
  const partsBytes = !file || parts ? await readFile(parts ?? demo.parts) : null
  const manifest = partsBytes ? JSON.parse(new TextDecoder().decode(partsBytes)) : null
  if (partsBytes && !manifest) throw Error('零件清单必须是 JSON 对象')
  const name = path.basename(source)
  const model = { ...await inspectModel(modelBytes, manifest), name }
  const { modelSha256, manifestSha256 } = model
  const canPublish = !!root && model.explicit
  const boot = {token:randomBytes(32).toString('hex'), modelSha256, manifestSha256, canPublish}
  // Pinning applies to the base only. compareModels checks the identity across files.
  const mapping = { ...manifest }
  delete mapping.modelSha256

  let cursor = 0, batch = null, closed = false, receiving = false, publishing = false
  const replies = [], revisions = new Map(), waiters = new Set()
  const checkpoint = () => ({cursor, submission:batch?.submission ?? null})
  const issues = () => batch?.review.issues ?? []
  const state = () => ({
    ...checkpoint(), zipSha256:batch?.zipSha256 ?? null, ids:issues().map(i => i.id),
    replies, revisions:[...revisions.values()].map(item => item.revision)
  })
  function notify() {
    cursor++
    for (const wake of waiters) wake()
  }
  function active(signal) {
    signal?.throwIfAborted()
    if (closed) throw Error('工作台会话已结束')
  }
  function current(submission, signal) {
    active(signal)
    if (!batch || submission !== batch.submission) throw Error('提交批次已失效，请重新读取批注')
  }

  async function handle(req, res) {
    const json = (code, value) => {
      res.writeHead(code, {'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(value))
    }
    if (req.method === 'POST' && req.url === '/agent/issues') {
      if (req.headers['content-type'] !== 'application/zip') return json(415, {error:'请发送工作台 ZIP'})
      if (Number(req.headers['content-length']) > maxZip) return json(413, {error:'修改包超过 128 MiB'})
      if (receiving) return json(409, {error:'上一批仍在校验，请稍后发送'})
      const stale = () => req.headers['x-meshreview-cursor'] !== String(cursor)
      const conflict = () => json(409, {error:'本次会话已有更新，请核对后重新发送或撤回'})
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
        return json(200, state())
      } catch (error) {
        req.resume()
        if (!res.destroyed) return json(400, {error:error.message})
      } finally { receiving = false }
      return
    }
    if (req.method !== 'GET') return json(405, {error:'请求方式不支持'})
    if (req.url === '/agent/state') return json(200, state())
    for (const {revision, bytes} of revisions.values()) {
      if (req.url !== revision.url && req.url !== '/agent/revision/' + revision.id + '.glb') continue
      res.writeHead(200, {'Content-Type':'model/gltf-binary', 'Content-Length':bytes.length})
      return res.end(bytes)
    }
    json(404, {error:'未找到当前批次的资源'})
  }

  async function wait({cursor:after, timeoutMs = 25000}, signal) {
    if (!Number.isSafeInteger(after) || after < 0 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
      throw Error('需要非负整数 cursor，timeoutMs 范围为 100 至 30000')
    }
    if (cursor === after) await new Promise(resolve => {
      function wake() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', wake)
        waiters.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, timeoutMs)
      waiters.add(wake)
      signal?.addEventListener('abort', wake, {once:true})
    })
    active(signal)
    return { ...checkpoint(), changed:cursor !== after }
  }

  async function publish(issue, {file, submission}, signal) {
    if (!root) throw Error('发布修订需要在启动时显式指定 --root')
    if (!issue.allowedIds.length) throw Error('批注只读，未授权修改任何零件')
    if (publishing) throw Error('正在检查其他修订，请稍后再试')
    publishing = true
    try {
      const {id} = issue
      let capacity = maxRevisions
      for (const [key, item] of revisions) if (key !== id) capacity -= item.bytes.length
      const bytes = await readRevision(root, file, capacity, signal).catch(error => {
        // Node filesystem errors include machine-specific absolute paths.
        if (error.syscall || error.path) throw Error('无法读取修订文件，请核对 --root 下的相对路径和权限')
        throw error
      })
      const revised = await inspectModel(bytes, mapping)
      const diff = await compareModels(model, revised, issue.allowedIds)
      current(submission, signal)
      if (!diff.ok) return { ...checkpoint(), published:false, diff,
        reason:'修订超出单条授权或零件身份需复核，未发布' }
      const modelSha256 = revised.modelSha256
      const revision = { id, name:path.basename(file), modelSha256, createdAt:now(), diff,
        url:'/agent/revision/' + id + '.glb?sha256=' + modelSha256 }
      revisions.set(id, {revision, bytes})
      notify()
      return { ...checkpoint(), published:true, diff, revision }
    } finally { publishing = false }
  }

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
    if (!['get_issue','reply_issue','publish_revision'].includes(tool)) throw Error('未知工具')
    if (tool !== 'get_issue') current(args.submission, signal)
    const issue = issues().find(item => item.id === args.id)
    if (!issue) throw Error('找不到当前批次的批注 UUID')
    const {id} = issue
    if (tool === 'get_issue') {
      const {submission, review, images} = batch
      const result = {}
      if (args.images !== undefined && typeof args.images !== 'boolean') throw Error('images 必须是布尔值')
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
        throw Error('回复需要 1 至 4000 字')
      }
      if (replies.length >= 1000) throw Error('本批回复达到 1000 条上限')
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
  const url = 'http://127.0.0.1:' + server.address().port + '/'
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
