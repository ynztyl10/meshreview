import { languageOf } from './locale.mjs'
import { errorSchema } from './error-schema.mjs'
import { en } from './en.mjs'
import { zh } from './zh.mjs'

/** @typedef {import('./error-schema.mjs').ErrorCode} ErrorCode */
/** @typedef {string | number} Parameter */

const maxLength = 256
// Localize known display values only. Protocol arguments keep their original identifiers.
const inputs = new Map([
  ['baseModel', { zh: '原始模型', en: 'the original model' }],
  ['revisionModel', { zh: '修订版模型', en: 'the revised model' }],
  ['manifest', { zh: '零件清单', en: 'the parts manifest' }],
  ['review', { zh: '批注文件', en: 'the review file' }]
])
const typesZh = new Map([
  ['string', '字符串'],
  ['boolean', '布尔值'],
  ['integer', '整数']
])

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
  const locale = languageOf(language)
  const template = (locale === 'en' ? en : zh)[code]
  return template.replace(/\{(\d+)\}/g, (_, index) => {
    const value = String(args[index])
    if (code === 'INPUT_READ_FAILED' && index === '0') return inputs.get(value)?.[locale] ?? value
    if (code === 'ARGUMENT_TYPE' && index === '1' && locale === 'zh') return typesZh.get(value) ?? value
    return value
  })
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
