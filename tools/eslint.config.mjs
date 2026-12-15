import js from '@eslint/js'
import globals from 'globals'
import { findVariable, getStaticValue } from '@eslint-community/eslint-utils'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorSchema } from '../src/error-schema.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const errors = resolve(root, 'src/errors.mjs')
// Local adapters are bound to the files that define them.
const adapters = new Map([
  ['src/model.mjs', ['invalid', 0]],
  ['src/archive.mjs', ['check', 1]],
  ['src/review.mjs', ['check', 1]],
  ['bin/bridge.mjs', ['reject', 1]]
])

function diagnosticIndex(callee, scope, filename) {
  const member = callee.type === 'MemberExpression' && !callee.computed
  const id = member ? callee.object : callee
  if (id.type !== 'Identifier') return
  const definition = findVariable(scope, id)?.defs[0]
  if (!definition) return
  if (definition.type !== 'ImportBinding') {
    const adapter = adapters.get(relative(root, filename).replaceAll('\\', '/'))
    if (!member && adapter?.[0] === id.name && definition.type !== 'Parameter') return adapter[1]
    return
  }
  const source = definition.parent.source.value
  if (source !== '/src/errors.mjs' && resolve(dirname(filename), source) !== errors) return
  const specifier = definition.node
  const name =
    member && specifier.type === 'ImportNamespaceSpecifier'
      ? callee.property.name
      : !member && specifier.imported?.name
  if (name === 'failure') return 0
  if (name === 'fromResponse') return 1
}

const knownDiagnostic = {
  meta: { schema: [] },
  create(context) {
    return {
      CallExpression(node) {
        const scope = context.sourceCode.getScope(node)
        const index = diagnosticIndex(node.callee, scope, context.filename)
        if (index === undefined) return
        const code = node.arguments[index]
        if (!code) return
        const resolved = getStaticValue(code, scope)
        if (!resolved) return // Runtime validation handles computed inputs.
        if (typeof resolved.value !== 'string' || !Object.hasOwn(errorSchema, resolved.value)) {
          context.report({ node: code, message: 'Unknown diagnostic code.' })
          return
        }
        const types = errorSchema[resolved.value]
        const args = node.arguments.slice(index + 1)
        if (args.some((arg) => arg.type === 'SpreadElement')) return
        if (args.length !== types.length) {
          context.report({ node, message: 'Argument count does not match the diagnostic schema.' })
          return
        }
        args.forEach((arg, i) => {
          const known = getStaticValue(arg, scope)
          if (known && typeof known.value !== types[i])
            context.report({ node: arg, message: 'Invalid diagnostic argument type.' })
        })
      }
    }
  }
}

export default [
  js.configs.recommended,
  { files: ['**/*.mjs'], rules: { 'no-empty': ['error', { allowEmptyCatch: true }] } },
  {
    files: ['bin/**/*.mjs', 'test/**/*.mjs', 'tools/**/*.mjs', 'examples/**/*.mjs', 'src/server.mjs'],
    languageOptions: { globals: globals.nodeBuiltin }
  },
  {
    files: ['src/**/*.mjs', 'web/**/*.mjs', 'test/browser*.mjs'],
    ignores: ['src/server.mjs'],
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
