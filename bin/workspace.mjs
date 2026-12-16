// Loopback adapters accept fixed operations and opaque project IDs only.
import { randomBytes } from 'node:crypto'
import { maxZip } from '../src/archive.mjs'
import { failure } from '../src/errors.mjs'
import { demo } from '../src/server.mjs'
import { diagnostic } from './diagnostics.mjs'
import { readSource } from './handoff.mjs'
import { createCatalog } from './catalog.mjs'
import { openProject } from './project-store.mjs'

export async function receiveArchive(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxZip) throw failure('ZIP_TOO_LARGE')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function projectEndpoint(store, path = '/project/review') {
  const boot = { token: randomBytes(32).toString('hex'), automatic: store.id ? true : undefined }
  const header = 'x-meshreview-revision'
  async function handle(req, res) {
    function reject(status, error) {
      req.resume()
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(diagnostic(error)))
    }
    if (req.url !== path) return reject(404, failure('RESOURCE_NOT_FOUND'))
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const snapshot = await store.read(req.method === 'GET')
        if (snapshot) {
          res.writeHead(200, { 'Content-Type': 'application/zip', [header]: snapshot.revision })
          res.end(req.method === 'GET' ? snapshot.bytes : undefined)
        } else {
          res.writeHead(204)
          res.end()
        }
        return
      }
      if (req.method !== 'POST') return reject(405, failure('METHOD_NOT_ALLOWED'))
      if (req.headers['content-type'] !== 'application/zip') return reject(415, failure('ZIP_REQUIRED'))
      if (Number(req.headers['content-length']) > maxZip) return reject(413, failure('ZIP_TOO_LARGE'))
      const expected = req.headers[header]
      if (!expected) return reject(409, failure('STORAGE_CONFLICT'))
      const next = await store.write(await receiveArchive(req), expected === 'none' ? null : expected)
      res.writeHead(204, { [header]: next })
      res.end()
    } catch (error) {
      const conflict = error instanceof Error && 'code' in error && error.code === 'STORAGE_CONFLICT'
      reject(conflict ? 409 : error instanceof Error && 'syscall' in error ? 500 : 400, error)
    }
  }
  return { boot, handle, matches: store.matches }
}

// Browsing history is restricted to ordinary workbenches. Bind each opened
// document separately, so switching one tab never retargets another tab.
function recentEndpoint(catalog) {
  const opened = new Map()
  const boot = { token: randomBytes(32).toString('hex') }
  async function handle(req, res) {
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    try {
      if (req.method === 'GET' && req.url === '/recent/list') return json(200, await catalog.list())
      const match =
        /^\/recent\/([a-f0-9]{64}-(?:[a-f0-9]{64}|nodes))\/(open|forget|parts\.json|review)$/.exec(req.url)
      if (!match) return json(404, {})
      const [, id, action] = match
      if (req.method === 'POST' && action === 'forget') {
        await catalog.forget(id)
        return json(200, {})
      }
      if (req.method === 'POST' && action === 'open') {
        const { modelBytes, partsBytes, store } = await catalog.reopen(id)
        opened.set(id, { partsBytes, project: projectEndpoint(store, '/recent/' + id + '/review') })
        res.writeHead(200, { 'Content-Type': 'model/gltf-binary' })
        res.end(modelBytes)
        return
      }
      const item = opened.get(id)
      if (item && action === 'review') return item.project.handle(req, res)
      if (req.method === 'GET' && action === 'parts.json' && item?.partsBytes) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(item.partsBytes)
        return
      }
      return json(404, {})
    } catch (error) {
      json(400, diagnostic(error))
    }
  }
  return { boot, handle }
}

export async function prepareWorkspace(file, parts, directory, { browserOnly = false, mcp = false } = {}) {
  const source = await readSource(file ?? demo.file, file ? parts : demo.parts)
  if (directory !== undefined)
    return { source, project: projectEndpoint(await openProject(directory, source.model)) }
  if (browserOnly) return { source }
  const catalog = createCatalog()
  const project = file ? projectEndpoint(catalog.automatic(source.model, file, parts)) : undefined
  if (!mcp && (file || (await catalog.list()).length))
    return { source, project, recent: recentEndpoint(catalog) }
  return { source, project }
}
