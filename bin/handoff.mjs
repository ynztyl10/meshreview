import { failure } from '../src/errors.mjs'
import { readInput } from './diagnostics.mjs'
import { openAsBlob } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { inspectRevision } from '../src/revision.mjs'
import { inspectModel, parseManifest } from '../src/model.mjs'
import { validateReview } from '../src/review.mjs'

export async function readBase(file, partsFile) {
  const { model, manifest } = await readSource(file, partsFile)
  return { model, manifest }
}

export async function readSource(file, partsFile) {
  const partsBytes = partsFile ? await readInput('manifest', () => readFile(partsFile)) : null
  const manifest = partsBytes ? parseManifest(new TextDecoder().decode(partsBytes)) : null
  const modelBytes = await readInput('baseModel', () => readFile(file))
  const model = await inspectModel(modelBytes, manifest)
  return { model: { ...model, name: basename(file) }, manifest, modelBytes, partsBytes }
}

export async function readHandoff(model, reviewFile) {
  if (!reviewFile) throw failure('REVIEW_REQUIRED')
  const ext = extname(reviewFile).toLowerCase()
  if (ext !== '.zip' && ext !== '.json') throw failure('REVIEW_FORMAT')
  const source = await readInput('review', async () => {
    // Node 22 openAsBlob may replace ENOENT with a generic ERR_INVALID_ARG_VALUE.
    // Keep the actual size checks on the blob used below.
    if (!(await stat(reviewFile)).isFile()) throw failure('FILE_REQUIRED')
    return openAsBlob(reviewFile)
  })
  if (ext === '.zip') {
    const { importZip } = await import('../src/archive.mjs')
    const result = await importZip(source, model)
    return { ...result, attachmentChecks: 'sha256' }
  }
  // Apply the same document limits as the ZIP reader. Never look up adjacent images.
  if (source.size > 8 * 1024 ** 2) throw failure('REVIEW_TOO_LARGE')
  const bytes = await source.arrayBuffer()
  let payload
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw failure('REVIEW_JSON')
  }
  if (payload?.issues?.length > 200) throw failure('ISSUE_LIMIT')
  return { review: validateReview(payload, model), images: new Map(), attachmentChecks: 'unavailable' }
}

function selectIssues(issues, issue) {
  if (issue === undefined) return issues
  const match = issues.find(i => i.id === issue)
  if (!match) throw failure('ISSUE_NOT_IN_HANDOFF')
  return [match]
}

async function extractImages(out, issues, images) {
  // importZip validates the complete archive and binds these fixed paths to UUIDs.
  const paths = issues.flatMap(i => i.reference ? [i.image, i.reference] : [i.image])
  await mkdir(out, { mode: 0o700 })
  for (const dir of new Set(paths.map(dirname))) await mkdir(join(out, dir), { mode: 0o700 })
  for (const path of paths) {
    const data = new Uint8Array(await images.get(path).arrayBuffer())
    await writeFile(join(out, path), data, { flag: 'wx', mode: 0o600 })
  }
  return paths
}

export async function reviewCommand([file], { parts, review: reviewFile, issue, out }) {
  const { model } = await readBase(file, parts)
  const { review, images, attachmentChecks } = await readHandoff(model, reviewFile)
  const selected = selectIssues(review.issues, issue)
  if (out !== undefined && attachmentChecks !== 'sha256') throw failure('EXTRACTION_REQUIRES_ZIP')
  const extracted = out === undefined ? [] : await extractImages(out, selected, images)
  const issues = selected.map(({ id, allowedIds, selectedId, hit, ...rest }) => ({
    id, readOnly: allowedIds.length === 0, allowedIds, selectedId, hit, ...rest
  }))
  return { ok: true, attachmentChecks, model: review.model, issues, extracted }
}

/** @param {string[]} files @param {{parts?:string,review?:string,issue?:string}} [options] */
export async function diffCommand([before, after], { parts, review: reviewFile, issue } = {}) {
  if (issue !== undefined && !reviewFile) throw failure('ISSUE_REQUIRES_REVIEW')
  const { model, manifest } = await readBase(before, parts)
  let allowed = []
  if (reviewFile !== undefined) {
    const { review } = await readHandoff(model, reviewFile)
    const selected = selectIssues(review.issues, issue)
    if (selected.length !== 1) throw failure('ISSUE_SELECTION_REQUIRED')
    allowed = selected[0].allowedIds
  }
  const bytes = await readInput('revisionModel', () => readFile(after))
  const { diff } = await inspectRevision(model, manifest, bytes, allowed)
  return diff
}
