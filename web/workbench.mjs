import { createDocuments, saveIssue, deleteIssue } from './documents.mjs'

/**
 * @typedef {Awaited<ReturnType<ReturnType<typeof createDocuments>['read']>>} Snapshot
 * @typedef {{sync(review: Snapshot['review'], images: Snapshot['images'], revision: Snapshot['revision']):void,
 *   refreshLabels():void, dispose():void}} Session
 */

// The workbench owns a single committed document. Only publish a new snapshot
// after the viewer or storage has accepted it. Rendering precedes Agent replies.
/**
 * @param {{storage: import('./documents.mjs').Storage, load(bytes: ArrayBuffer, parts: Snapshot['model']['parts']):Promise<void>,
 *   connect(connection: unknown, model: Snapshot['model'], project: Snapshot['project']): Session | undefined,
 *   render(document: Snapshot, opened: boolean): void, lock(): void}} ports
 */
export function createWorkbench({ storage, load, connect, render, lock }) {
  const documents = createDocuments(storage)
  let current = null
  let agent
  let selected = null
  let active = null
  let draft = null
  /** @type {'idle'|'loading'|'saving'|'importing'} */
  let phase = 'idle'
  const blocked = () => phase !== 'idle' || !!draft

  /**
   * @template T
   * @param {'loading'|'saving'|'importing'} action
   * @param {() => Promise<T>} task
   */
  async function run(action, task) {
    phase = action
    try {
      lock()
      return await task()
    } finally {
      phase = 'idle'
      lock()
    }
  }
  function publish() {
    render(current, phase === 'loading')
    agent?.sync(current.review, current.images, current.revision)
  }
  async function open(source) {
    if (blocked()) return false
    return run('loading', async () => {
      const input = await source()
      const next = await documents.read(input)
      await load(next.baseBytes, next.model.parts)
      agent?.dispose()
      current = next
      selected = active = null
      agent = connect(input.options.agent, next.model, next.project)
      publish()
      return true
    })
  }
  function select(id, issueId = null) {
    if (!current || blocked()) return false
    selected = id
    active = issueId
    return true
  }
  function edit(hit, previous) {
    const id = hit?.id ?? previous?.selectedId ?? selected
    if (previous && !current?.review.issues.includes(previous)) return false
    if (!id || !select(id, previous?.id)) return false
    draft = { hit, previous, id, ref: current.images.get(previous?.reference), pending: false }
    lock()
    return true
  }
  function cancel() {
    if (!draft || phase !== 'idle') return false
    draft = null
    lock()
    return true
  }
  // Replacing the draft object invalidates any outstanding decode, even if
  // the user removes a reference and attaches another in the same editor.
  function removeReference() {
    if (!draft || phase !== 'idle') return false
    draft = { ...draft, ref: null, pending: false }
    lock()
    return true
  }
  async function attach(decode) {
    if (!draft || draft.pending || phase !== 'idle') return false
    const target = draft
    target.pending = true
    lock()
    try {
      const ref = await decode()
      if (target !== draft) return false
      target.ref = ref
      return true
    } catch (error) {
      if (target !== draft) return false
      throw error
    } finally {
      if (target === draft) {
        target.pending = false
        lock()
      }
    }
  }
  function commit(change) {
    return run('saving', async () => {
      const next = await change()
      current = await documents.write(current, next)
      active = next.active
      draft = null
      publish()
      return true
    })
  }
  async function save(fields, capture) {
    if (!draft || draft.pending || phase !== 'idle') return false
    return commit(() => saveIssue(current, draft, fields, capture))
  }
  async function remove(issue) {
    if (blocked() || !current?.review.issues.includes(issue)) return false
    return commit(() => ({
      ...deleteIssue(current, issue),
      active: active === issue.id ? null : active
    }))
  }
  async function prepareImport(read) {
    if (!current || blocked()) return null
    const base = current
    return run('importing', async () => ({ base, data: await read(base.model) }))
  }
  async function replace(expected, data) {
    if (!current || blocked() || current !== expected) return false
    return commit(() => ({ ...data, active: null }))
  }

  return {
    refreshSessionLabels() {
      agent?.refreshLabels()
    },
    open,
    select,
    edit,
    cancel,
    attach,
    removeReference,
    save,
    remove,
    prepareImport,
    replace,
    get current() {
      return current
    },
    get selected() {
      return selected
    },
    get active() {
      return active
    },
    get draft() {
      return draft
    },
    get blocked() {
      return blocked()
    },
    get loading() {
      return phase === 'loading'
    },
    get busy() {
      return phase !== 'idle'
    },
    get hasTemporary() {
      return documents.hasTemporary
    },
    get warnOnLeave() {
      return !!draft || phase === 'saving' || documents.hasTemporary
    }
  }
}
