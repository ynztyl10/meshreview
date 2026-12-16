// One default project per model and normalized manifest. A disposable pointer
// lives beside each store, so unrelated projects never rewrite a shared index.
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { mkdir, lstat, readFile, readdir, rename, unlink, utimes, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { failure } from '../src/errors.mjs'
import { readSource } from './handoff.mjs'
import { openProject } from './project-store.mjs'

const key = (model) => model.modelSha256 + '-' + (model.manifestSha256 ?? 'nodes')
const valid = /^[a-f0-9]{64}-(?:[a-f0-9]{64}|nodes)$/
const missing = (error) => error?.code === 'ENOENT'
const unavailable = () => failure('RECENT_UNAVAILABLE')

export function home() {
  if (process.env.MESHREVIEW_HOME) return resolve(process.env.MESHREVIEW_HOME)
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'MeshReview')
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'MeshReview')
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'meshreview')
}

export function createCatalog(root = home()) {
  const base = join(root, 'projects')
  const pointer = (id) => join(base, id, 'recent.json')

  async function exists(id) {
    if (!valid.test(id)) throw unavailable()
    try {
      if (!(await lstat(join(base, id))).isDirectory()) throw unavailable()
      return true
    } catch (error) {
      if (missing(error)) return false
      throw error
    }
  }

  async function entry(id) {
    if (!(await exists(id))) throw unavailable()
    const path = pointer(id)
    const info = await lstat(path)
    if (!info.isFile() || info.size > 65536) throw unavailable()
    const data = JSON.parse(await readFile(path, 'utf8'))
    if (
      data.version !== 1 ||
      !isAbsolute(data.file) ||
      (data.parts !== null && !isAbsolute(data.parts)) ||
      (data.parts === null) !== id.endsWith('-nodes')
    )
      throw unavailable()
    return {
      id,
      file: data.file,
      parts: data.parts,
      name: data.name || basename(data.file),
      empty: data.empty === true,
      updated: info.mtimeMs
    }
  }

  async function list() {
    let names
    try {
      names = await readdir(base)
    } catch (error) {
      if (missing(error)) return []
      throw error
    }
    const rows = []
    for (const id of names.filter((name) => valid.test(name))) {
      // One missing, damaged or newer pointer must not hide the other projects.
      const item = await entry(id).catch(() => null)
      if (item)
        rows.push({
          id,
          name: item.name,
          parts: item.parts && basename(item.parts),
          updated: item.updated
        })
    }
    return rows.sort((a, b) => b.updated - a.updated).slice(0, 10)
  }

  async function forget(id) {
    if (await exists(id))
      await unlink(pointer(id)).catch((error) => {
        if (!missing(error)) throw error
      })
  }

  function automatic(model, file, parts) {
    const id = key(model),
      dir = join(base, id)
    const record = { version: 1, file: resolve(file), parts: parts ? resolve(parts) : null, name: model.name }
    let store
    async function current(create = false) {
      if (!store && ((await exists(id)) || create)) store = await openProject(dir, model, { lazy: true })
      return store
    }
    async function remember(empty = false) {
      const temp = join(dir, '.' + randomUUID() + '.tmp')
      try {
        await writeFile(temp, JSON.stringify({ ...record, empty }), { flag: 'wx', mode: 0o600 })
        await rename(temp, pointer(id))
      } finally {
        await unlink(temp).catch(() => {})
      }
    }
    return {
      id,
      async register() {
        const saved = await (await current(true)).read()
        await remember(!saved)
        return { id, name: model.name, parts: parts ? basename(parts) : null }
      },
      async read(touch = true) {
        const saved = await (await current())?.read()
        if (saved && touch) await remember().catch(() => {})
        return saved
      },
      async write(bytes, expected) {
        const revision = await (await current(true)).write(bytes, expected)
        // A metadata failure must not report a committed review as unsaved.
        await remember().catch(() => {})
        return revision
      },
      async matches(expected, digest) {
        return (await current())?.matches(expected, digest) ?? false
      }
    }
  }

  async function reopen(id) {
    try {
      let { file, parts, name, empty } = await entry(id)
      const verified = async () => {
        const source = await readSource(file, parts)
        if (key(source.model) !== id) throw unavailable()
        return source
      }
      // CLI opens can supersede the pointer, but a retained copy is still usable.
      const { model, modelBytes, partsBytes } = await verified().catch(() => {
        const copy = join(base, id, 'model.glb')
        if (file === copy) throw unavailable()
        file = copy
        parts = parts ? join(base, id, 'parts.json') : null
        return verified()
      })
      const store = automatic({ ...model, name }, file, parts)
      if (!(await store.read(false))) {
        if (!empty) throw unavailable()
        const now = new Date()
        await utimes(pointer(id), now, now).catch(() => {})
      }
      return { modelBytes, partsBytes, store }
    } catch {
      throw unavailable()
    }
  }
  async function register(model, file, parts) {
    return automatic(model, file, parts).register()
  }

  async function copy(model, modelBytes, partsBytes) {
    const id = key(model),
      dir = join(base, id)
    if (!(await exists(id))) await mkdir(dir, { recursive: true, mode: 0o700 })
    // Browser filenames are display labels only. Never use one as a path.
    async function put(name, bytes) {
      const path = join(dir, name)
      const temp = join(dir, '.' + randomUUID() + '.tmp')
      try {
        await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 })
        await rename(temp, path)
      } finally {
        await unlink(temp).catch(() => {})
      }
      return path
    }
    const file = await put('model.glb', modelBytes)
    const parts = partsBytes ? await put('parts.json', partsBytes) : null
    const store = automatic(model, file, parts)
    const item = await store.register()
    return { item, store, partsBytes }
  }
  return { automatic, list, forget, reopen, register, copy }
}
