import { textFor } from './messages.mjs'
import { errorPayload, failure } from '../src/errors.mjs'

// Preserve native fs codes for internal callers. Only the role crosses the boundary.
/** @template T
 * @param {'baseModel'|'revisionModel'|'manifest'|'review'} role
 * @param {() => Promise<T>} read
 */
export async function readInput(role, read) {
  try {
    return await read()
  } catch (error) {
    if (error instanceof Error && 'syscall' in error) Object.assign(error, { inputRole: role })
    throw error
  }
}

/** @param {unknown} error */
export function diagnostic(error) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (error.code === 'EADDRINUSE') error = failure('PORT_IN_USE')
    else if ('syscall' in error && typeof error.syscall === 'string') {
      const role = 'inputRole' in error ? error.inputRole : undefined
      error =
        typeof role === 'string' && ['baseModel', 'revisionModel', 'manifest', 'review'].includes(role)
          ? failure('INPUT_READ_FAILED', role, error.syscall, error.code)
          : failure('SYSTEM_ERROR', error.syscall, error.code)
    }
  }
  return errorPayload(error, process.env.MESHREVIEW_LANG)
}

/** @param {unknown} error */
export function localDiagnostic(error) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (error.code.startsWith('ERR_PARSE_ARGS_')) {
      return {
        code: error.code,
        error: textFor(error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? 'unknownOption' : 'invalidValue')
      }
    }
  }
  return diagnostic(error)
}
