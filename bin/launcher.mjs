// A single discovery record per data home. Only the CLI can register local
// paths. A browser opens a content ID and never receives a session secret.
import { mkdir, readFile, rename, writeFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createCatalog, home } from './catalog.mjs'
import { readSource } from './handoff.mjs'
import { startSession, stopSession } from './session.mjs'
import { failure } from '../src/errors.mjs'

const location = () => join(home(), 'workbench.json')

export async function advertise(url, id, session = undefined) {
  await mkdir(home(), { recursive: true, mode: 0o700 })
  const temp = join(home(), randomUUID() + '.tmp')
  try {
    await writeFile(temp, JSON.stringify({ url, id, session }), { flag: 'wx', mode: 0o600 })
    await rename(temp, location())
  } finally {
    await unlink(temp).catch(() => {})
  }
}

async function current() {
  try {
    const record = JSON.parse(await readFile(location(), 'utf8'))
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(record.url) || !record.id) return
    const response = await fetch(record.url + 'boot.json', {
      redirect: 'error',
      signal: AbortSignal.timeout(1500)
    })
    if (response.ok && (await response.json()).home === record.id) return record
  } catch {
    /* A previous workbench may have exited. */
  }
}

export async function stopDefault() {
  const active = await current()
  if (!active?.session) throw failure('NO_BACKGROUND')
  return stopSession(active.session)
}

export async function openModel(file, parts) {
  const { model } = await readSource(file, parts)
  const active = (await current()) ?? (await startSession({}))
  const item = await createCatalog().register(model, file, parts)
  return {
    ok: true,
    url: active.url + '#project=' + item.id,
    session: active.session,
    name: model.name,
    sample: false,
    mode: model.explicit ? 'parts' : 'nodes',
    count: model.parts.length,
    modelSha256: model.modelSha256,
    manifestSha256: model.manifestSha256
  }
}
