import { errorPayload, MeshReviewError } from '../src/errors.mjs'

const language = new URLSearchParams(location.search).get('lang') ?? 'zh'

/** @param {unknown} error */
export function describe(error) {
  if (error instanceof Error && !(error instanceof MeshReviewError)) return error.message
  return errorPayload(error, language).error
}
