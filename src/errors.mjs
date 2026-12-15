import { en } from './en.mjs'
import { zh } from './zh.mjs'

/** @typedef {keyof typeof en} ErrorCode */
/** @typedef {string | number} Parameter */

/** @param {ErrorCode} code @param {Parameter[]} args @param {string} language */
function format(code, args, language) {
  const template = (language === 'en' ? en : zh)[code]
  return template.replace(/\{(\d+)\}/g, (_, index) => String(args[index]))
}

export class MeshReviewError extends Error {
  /** @param {ErrorCode} code @param {Parameter[]} args */
  constructor(code, ...args) {
    super(format(code, args, 'en'))
    this.name = 'MeshReviewError'
    this.code = code
    this.args = args
  }
}

/** @param {ErrorCode} code @param {Parameter[]} args */
export function failure(code, ...args) {
  return new MeshReviewError(code, ...args)
}

// Only send known diagnostics across process, worker and HTTP boundaries.
/** @param {unknown} error @param {string} [language] */
export function errorPayload(error, language = 'zh') {
  const { code, args } = error instanceof MeshReviewError ? error : failure('UNEXPECTED')
  return { code, error: format(code, args, language), ...(args.length ? { args } : {}) }
}

/** @param {unknown} value @returns {value is ErrorCode} */
function known(value) {
  return typeof value === 'string' && Object.hasOwn(en, value)
}

/** @param {unknown} value @param {ErrorCode} fallback */
export function fromResponse(value, fallback) {
  if (!value || typeof value !== 'object' || !('code' in value) || !known(value.code))
    return failure(fallback)
  const args = 'args' in value ? value.args : []
  const expected = en[value.code].match(/\{\d+\}/g)?.length ?? 0
  if (
    !Array.isArray(args) ||
    args.length !== expected ||
    !args.every((v) => typeof v === 'string' || typeof v === 'number')
  )
    return failure(fallback)
  return failure(value.code, ...args)
}
