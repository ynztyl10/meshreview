import js from '@eslint/js'
import globals from 'globals'
import { en } from '../src/en.mjs'

// Validate literal codes even in modules that have not opted into type checking.
const knownDiagnostic = {
  meta: { schema: [] },
  create(context) {
    return {
      CallExpression(node) {
        const name = node.callee.name
        let index
        if (name === 'failure' || (name === 'invalid' && context.filename.endsWith('model.mjs'))) index = 0
        else if (
          name === 'fromResponse' ||
          name === 'check' ||
          (name === 'reject' && context.filename.endsWith('bridge.mjs'))
        )
          index = 1
        else return
        const code = node.arguments[index]
        if (code?.type !== 'Literal') return
        if (!Object.hasOwn(en, code.value)) {
          context.report({ node: code, message: 'Unknown diagnostic code.' })
          return
        }
        const expected = en[code.value].match(/\{\d+\}/g)?.length ?? 0
        if (node.arguments.length - index - 1 !== expected) {
          context.report({ node, message: 'Argument count does not match the diagnostic template.' })
        }
      }
    }
  }
}

export default [
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: { 'no-empty': ['error', { allowEmptyCatch: true }] }
  },
  {
    files: ['src/**/*.mjs', 'web/**/*.mjs', 'test/browser*.mjs'],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ['bin/**/*.mjs', 'src/**/*.mjs', 'web/**/*.mjs'],
    plugins: { meshreview: { rules: { 'known-diagnostic': knownDiagnostic } } },
    rules: {
      'meshreview/known-diagnostic': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "ThrowStatement > :matches(NewExpression, CallExpression)[callee.name='Error']",
          message: 'Use failure(code, ...args) and add localized text to the catalogs.'
        }
      ]
    }
  }
]
