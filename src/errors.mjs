import { errorSchema } from './error-schema.mjs'
import { en } from './en.mjs'
import { zh } from './zh.mjs'

/** @typedef {import('./error-schema.mjs').ErrorCode} ErrorCode */
/** @typedef {string | number} Parameter */

const maxLength = 256

/** @param {unknown} code @returns {code is ErrorCode} */
function known(code) {
  return typeof code === 'string' && Object.hasOwn(errorSchema, code)
}

/** @param {ErrorCode} code @param {unknown} args @returns {args is Parameter[]} */
function valid(code, args) {
  const types = errorSchema[code]
  return (
    Array.isArray(args) &&
    args.length === types.length &&
    types.every((type, i) => (type === 'number' ? Number.isFinite(args[i]) : typeof args[i] === 'string'))
  )
}

/** @param {Parameter} value */
function bounded(value) {
  if (typeof value === 'number' || value.length <= maxLength) return value
  return value.slice(0, maxLength - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

/** @param {ErrorCode} code @param {Parameter[]} args @param {string} language */
function format(code, args, language) {
  const template = (language === 'en' ? en : zh)[code]
  return template.replace(/\{(\d+)\}/g, (_, index) => String(args[index]))
}

export class MeshReviewError extends Error {
  /** @param {ErrorCode} code @param {Parameter[]} args */
  constructor(code, ...args) {
    if (!known(code) || !valid(code, args)) {
      code = 'UNEXPECTED'
      args = []
    }
    const safe = args.map(bounded)
    super(format(code, safe, 'en'))
    this.name = 'MeshReviewError'
    this.code = code
    this.args = safe
  }
}

/** @param {ErrorCode} code @param {Parameter[]} args */
export function failure(code, ...args) {
  return new MeshReviewError(code, ...args)
}

// Recheck mutable errors before crossing process, worker and HTTP boundaries.
/** @param {unknown} error @param {string} [language] */
export function errorPayload(error, language = 'zh') {
  const { code, args } =
    error instanceof MeshReviewError && known(error.code) && valid(error.code, error.args)
      ? error
      : { code: /** @type {const} */ ('UNEXPECTED'), args: [] }
  const safe = args.map(bounded)
  return { code, error: format(code, safe, language), ...(safe.length ? { args: safe } : {}) }
}

/** @param {unknown} value @param {ErrorCode} fallback */
export function fromResponse(value, fallback) {
  if (!value || typeof value !== 'object' || !('code' in value) || !known(value.code))
    return failure(fallback)
  const args = 'args' in value ? value.args : []
  return valid(value.code, args) ? failure(value.code, ...args) : failure(fallback)
}
