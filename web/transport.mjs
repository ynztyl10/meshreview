import { failure, fromResponse } from '../src/errors.mjs'
import { createProjectStorage } from './project.mjs'
import { parseManifest } from '../src/model.mjs'

/** @param {string} url */
async function asset(url) {
  const response = await fetch(url)
  if (!response.ok) throw failure('BOOT_ASSET', url)
  return response
}

export async function startup() {
  const options = await (await asset('/boot.json')).json()
  const recent = options.recent && createRecent(options.recent.token)
  return { options, recent }
}

export async function loadWorkbench(options) {
  const sample = !!options.home
  const bytes = await (await asset(sample ? '/sample.glb' : '/model.glb')).arrayBuffer()
  const manifest =
    sample || options.manifest
      ? parseManifest(await (await asset(sample ? '/sample.json' : '/parts.json')).text())
      : null
  const project = options.project && createProjectStorage(options.project.token, options.project.automatic)
  return { options: sample ? { name: 'pocket.glb', sample: true } : options, bytes, manifest, project }
}

function createRecent(token) {
  async function request(path, method = 'GET') {
    const response = await fetch('/recent/' + path, {
      method,
      headers: { 'X-MeshReview-Token': token },
      redirect: 'error'
    })
    if (!response.ok) throw failure('RECENT_UNAVAILABLE')
    return response
  }
  return {
    async copy(file, parts) {
      if (file.size + (parts?.size ?? 0) > 256 * 1024 ** 2) throw failure('MODEL_COPY_LIMIT')
      if (parts && !parts.size) throw failure('MANIFEST_JSON')
      const response = await fetch('/recent/copy', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'X-MeshReview-Token': token,
          'X-Model-Name': encodeURIComponent(file.name),
          'X-Manifest-Size': String(parts?.size ?? 0)
        },
        body: new Blob(parts ? [parts, file] : [file], { type: 'application/octet-stream' })
      })
      if (!response.ok) throw fromResponse(await response.json().catch(() => ({})), 'MODEL_COPY_FAILED')
      const { id } = await response.json()
      return { id, project: createProjectStorage(token, true, '/recent/' + id + '/review') }
    },
    async list() {
      return (await request('list')).json()
    },
    async forget(id) {
      await request(id + '/forget', 'POST')
    },
    async open({ id, name, parts }) {
      const bytes = await (await request(id + '/open', 'POST')).arrayBuffer()
      const manifest = parts ? parseManifest(await (await request(id + '/parts.json')).text()) : null
      const project = createProjectStorage(token, true, '/recent/' + id + '/review')
      return { options: { name }, bytes, manifest, project }
    }
  }
}

/** @param {string} token @param {AbortSignal} signal */
export function createAgentRequest(token, signal) {
  /** @param {string} path @param {Blob} [body] @param {number} [cursor] @param {string} [revision] */
  return async function request(path, body, cursor, revision) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith('/agent/'))
      throw failure('INVALID_SESSION_URL')
    const headers = { 'X-MeshReview-Token': token }
    if (body) headers['X-MeshReview-Cursor'] = String(cursor)
    if (revision) headers['X-MeshReview-Revision'] = revision
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      body,
      headers,
      redirect: 'error',
      signal
    })
    if (!response.ok) {
      const reason = await response.json().catch(() => ({}))
      throw fromResponse(reason, 'CONNECTION_LOST')
    }
    return response
  }
}
