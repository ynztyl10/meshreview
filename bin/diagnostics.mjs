import { errorPayload, failure } from '../src/errors.mjs'

/** @param {unknown} error */
export function diagnostic(error) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (error.code === 'EADDRINUSE') error = failure('PORT_IN_USE')
    else if ('syscall' in error && typeof error.syscall === 'string') {
      error = failure('SYSTEM_ERROR', error.syscall, error.code)
    }
  }
  return errorPayload(error, process.env.MESHREVIEW_LANG)
}

/** @param {unknown} error */
export function localDiagnostic(error) {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    if (error.code.startsWith('ERR_PARSE_ARGS_')) {
      return { code: error.code, error: error.message }
    }
  }
  return diagnostic(error)
}
