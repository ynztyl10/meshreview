import assert from 'node:assert/strict'

// Hold the secondary renderer at the loader boundary until the user closes the
// comparison and selects another part. No wall-clock delay or network needed.
export async function stalePreview(page) {
  const result = await page.evaluate(async () => {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    const { openComparison } = await import('/compare.mjs')
    const { inspectModel } = await import('/src/model.mjs')
    const { recolorPocket } = await import('/src/demo.mjs')
    const bytes = await (await fetch('/model.glb')).arrayBuffer()
    const manifest = await (await fetch('/parts.json')).json()
    const model = await inspectModel(bytes, manifest)
    const issue = { id: 'lens', allowedIds: ['Glass@1'], note: 'lens' }
    let selection = 'Glass@1'
    const viewer = {
      snapshot: () => ({}),
      select: (id) => {
        selection = id
      }
    }
    const started = Promise.withResolvers()
    const load = Promise.withResolvers()
    const original = GLTFLoader.prototype.parseAsync
    GLTFLoader.prototype.parseAsync = () => {
      started.resolve()
      return load.promise
    }
    try {
      const pending = openComparison(
        { viewer, model, manifest, selected: selection, issues: () => [issue], display: (id) => id },
        {
          id: issue.id,
          sha: '12345678',
          name: 'lens.glb',
          watch: () => () => {},
          arrayBuffer: async () => recolorPocket(bytes)
        }
      )
      await Promise.race([
        started.promise,
        pending.then(() => {
          throw Error('Preview did not start')
        })
      ])
      const modal = document.querySelector('#modal')
      const closed = new Promise((resolve) => modal.addEventListener('close', resolve, { once: true }))
      modal.close()
      await closed
      const released = !document.querySelector('.comparison-renderer')
      viewer.select('Grip@1')
      load.reject(Error('Late preview failure'))
      await pending
      return { selection, released }
    } finally {
      GLTFLoader.prototype.parseAsync = original
    }
  })
  assert.deepEqual(result, { selection: 'Grip@1', released: true })
}
