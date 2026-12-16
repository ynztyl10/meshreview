import { exportZip, importZip } from '../src/archive.mjs'
import { failure, fromResponse } from '../src/errors.mjs'

// Same document contract as browser storage. The server owns the directory,
// snapshot selection and concurrency check. A missing header is never "empty".
export function createProjectStorage(token, automatic = false, path = '/project/review') {
  const header = 'X-MeshReview-Revision'
  /** @param {string} method @param {Blob} [body] @param {string|null} [expected] */
  async function request(method, body, expected) {
    const headers = { 'X-MeshReview-Token': token }
    if (body) headers[header] = expected ?? 'none'
    const response = await fetch(path, { method, body, headers, redirect: 'error' })
    if (!response.ok) throw fromResponse(await response.json().catch(() => ({})), 'PROJECT_INVALID')
    if (!body && response.status === 204) return { response, revision: null }
    const revision = response.headers.get(header)
    if (!revision) throw failure('PROJECT_INVALID')
    return { response, revision }
  }
  return {
    automatic,
    async read(model) {
      const { response, revision } = await request('GET')
      if (!revision) return undefined
      return { ...(await importZip(await response.blob(), model)), revision }
    },
    async write(_model, { review, images }, expected) {
      const body = await exportZip(review, images)
      const { revision } = await request('POST', body, expected)
      if (!revision) throw failure('PROJECT_INVALID')
      return revision
    },
    async revision() {
      return (await request('HEAD')).revision
    }
  }
}
