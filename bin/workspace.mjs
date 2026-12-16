// Loopback adapters. Only the startup model can have a project, and neither
// filenames nor project paths are accepted from a browser.
import { randomBytes } from 'node:crypto'
import { maxZip } from '../src/archive.mjs'
import { failure } from '../src/errors.mjs'
import { demo } from '../src/server.mjs'
import { diagnostic } from './diagnostics.mjs'
import { readSource } from './handoff.mjs'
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

function projectEndpoint(store) {
  const boot = { token: randomBytes(32).toString('hex') }
  const header = 'x-meshreview-revision'
  async function handle(req, res) {
    function reject(status, error) {
      req.resume()
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(diagnostic(error)))
    }
    if (req.url !== '/project/review') return reject(404, failure('RESOURCE_NOT_FOUND'))
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const snapshot = await store.read()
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

export async function prepareWorkspace(file, parts, directory) {
  const source = await readSource(file ?? demo.file, file ? parts : demo.parts)
  const project =
    directory === undefined ? undefined : projectEndpoint(await openProject(directory, source.model))
  return { source, project }
}
