// A project contains only verified v1 handoffs for one model + manifest.
// No mutable index or lock to repair after a process exits mid-save.
import { createHash, randomUUID } from 'node:crypto'
import { constants, link, lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { contentDigest, importZip, maxZip } from '../src/archive.mjs'
import { failure } from '../src/errors.mjs'

const revision = (n, bytes) => n + '-' + createHash('sha256').update(bytes).digest('hex')
const invalid = () => failure('PROJECT_INVALID')
const conflict = () => failure('STORAGE_CONFLICT')

async function flushDirectory(dir) {
  // Directory fsync is not available on every filesystem.
  const handle = await open(dir, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

// Automatic projects are validated on their first read/write. Explicit
// directories must also fail before the CLI advertises a ready session.
export async function openProject(directory, model, { lazy = false } = {}) {
  if (typeof directory !== 'string' || !directory.trim()) throw invalid()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const dir = join(await realpath(directory), '.meshreview')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const identity = await lstat(dir)
  const slot = (n) => join(dir, 'review-' + String(n).padStart(12, '0') + '.zip')

  async function latest() {
    const current = await lstat(dir)
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw invalid()
    let n = 0
    for (const name of await readdir(dir)) {
      if (/^\.[a-f0-9-]{36}\.tmp$/.test(name)) continue
      const match = /^review-(\d{12})\.zip$/.exec(name)
      if (!match || !Number(match[1])) throw invalid()
      n = Math.max(n, Number(match[1]))
    }
    return n
  }

  async function read() {
    const n = await latest()
    if (!n) return null
    const path = slot(n)
    const file = await lstat(path)
    if (!file.isFile() || file.size > maxZip) throw invalid()
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (stat.dev !== file.dev || stat.ino !== file.ino || stat.size !== file.size) throw invalid()
      const bytes = await handle.readFile()
      const data = await importZip(new Blob([bytes]), model)
      return { n, revision: revision(n, bytes), bytes, ...data }
    } finally {
      await handle.close()
    }
  }

  async function write(bytes, expected) {
    await importZip(new Blob([bytes]), model)
    const base = await read()
    if ((base?.revision ?? null) !== expected) throw conflict()
    const n = (base?.n ?? 0) + 1
    if (n > 999999999999) throw invalid()
    const temp = join(dir, '.' + randomUUID() + '.tmp')
    const handle = await open(temp, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        await handle.close()
      }
      // Atomic no-replace across processes. Two writers based on the same
      // snapshot compete for the same slot, even for an empty first review.
      if ((await latest()) !== n - 1) throw conflict()
      try {
        await link(temp, slot(n))
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw conflict()
        throw error
      }
      // A suspended writer can resume after its slot has already been retired.
      // It cannot replace the head, and must not acknowledge the obsolete save.
      if ((await latest()) > n + 1) {
        await unlink(slot(n)).catch(() => {})
        throw conflict()
      }
      await flushDirectory(dir).catch(() => {})
      // Bound normal disk use to the current handoff and one recovery copy.
      if (n > 2) await unlink(slot(n - 2)).catch(() => {})
      return revision(n, bytes)
    } finally {
      await unlink(temp).catch(() => {})
    }
  }

  async function matches(expected, digest) {
    const snapshot = await read()
    if (!snapshot || snapshot.revision !== expected) return false
    const hash = await contentDigest(snapshot.review, snapshot.images)
    // A peer may have committed while the attachments were being hashed.
    return hash === digest && (await latest()) === snapshot.n
  }

  if (!lazy) await read()
  return { read, write, matches }
}
