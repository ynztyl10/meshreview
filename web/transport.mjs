import { failure, fromResponse } from '../src/errors.mjs'
import { parseManifest } from '../src/model.mjs'

async function asset(url) {
  const response = await fetch(url)
  if (!response.ok) throw failure('BOOT_ASSET', url)
  return response
}

export async function loadWorkbench() {
  const options = await (await asset('/boot.json')).json()
  const bytes = await (await asset('/model.glb')).arrayBuffer()
  const manifest = options.manifest ? parseManifest(await (await asset('/parts.json')).text()) : null
  return { options, bytes, manifest }
}

export function createAgentRequest(token, signal) {
  return async function request(path, body, cursor) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith('/agent/'))
      throw failure('INVALID_SESSION_URL')
    const headers = { 'X-MeshReview-Token': token }
    if (body) headers['X-MeshReview-Cursor'] = String(cursor)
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
