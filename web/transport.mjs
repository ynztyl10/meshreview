import { failure, fromResponse } from '../src/errors.mjs'
import { createProjectStorage } from './project.mjs'
import { parseManifest } from '../src/model.mjs'

/** @param {string} url */
async function asset(url) {
  const response = await fetch(url)
  if (!response.ok) throw failure('BOOT_ASSET', url)
  return response
}

export async function loadWorkbench() {
  const options = await (await asset('/boot.json')).json()
  const bytes = await (await asset('/model.glb')).arrayBuffer()
  const manifest = options.manifest ? parseManifest(await (await asset('/parts.json')).text()) : null
  const project = options.project && createProjectStorage(options.project.token)
  return { options, bytes, manifest, project }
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
