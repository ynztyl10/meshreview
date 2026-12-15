import { openAsBlob } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { compareModels } from '../src/diff.mjs'
import { inspectModel } from '../src/model.mjs'
import { validateReview } from '../src/review.mjs'

export async function readBase(file, partsFile) {
  const manifest = partsFile ? JSON.parse(await readFile(partsFile, 'utf8')) : null
  const model = await inspectModel(await readFile(file), manifest)
  return { model: { ...model, name: basename(file) }, manifest }
}

export async function readHandoff(model, reviewFile) {
  if (!reviewFile) throw Error('请用 --review 指定工作台导出的 ZIP 或 review.json')
  const ext = extname(reviewFile).toLowerCase()
  if (ext === '.zip') {
    const { importZip } = await import('../src/archive.mjs')
    const result = await importZip(await openAsBlob(reviewFile), model)
    return { ...result, attachmentChecks: 'sha256' }
  }
  if (ext !== '.json') throw Error('仅支持工作台导出的 ZIP 或 review.json')
  // Apply the same document limits as the ZIP reader. Never look up adjacent images.
  const source = await openAsBlob(reviewFile)
  if (source.size > 8 * 1024 ** 2) throw Error('review.json 超过 8 MiB')
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer()))
  if (payload?.issues?.length > 200) throw Error('每包最多 200 条批注')
  return { review: validateReview(payload, model), images: new Map(), attachmentChecks: 'unavailable' }
}

function selectIssues(issues, issue) {
  if (issue === undefined) return issues
  const match = issues.find(i => i.id === issue)
  if (!match) throw Error('--issue 未匹配交接文件中的批注 UUID')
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
  if (out !== undefined && attachmentChecks !== 'sha256') throw Error('--out 需要含校验清单和图片的原始 ZIP')
  const extracted = out === undefined ? [] : await extractImages(out, selected, images)
  const issues = selected.map(({ id, allowedIds, selectedId, hit, ...rest }) => ({
    id, readOnly: allowedIds.length === 0, allowedIds, selectedId, hit, ...rest
  }))
  return { ok: true, attachmentChecks, model: review.model, issues, extracted }
}

export async function diffCommand([before, after], { parts, review: reviewFile, issue } = {}) {
  if (issue !== undefined && !reviewFile) throw Error('--issue 需要搭配 --review')
  const { model, manifest } = await readBase(before, parts)
  let allowed = []
  if (reviewFile !== undefined) {
    const { review } = await readHandoff(model, reviewFile)
    const selected = selectIssues(review.issues, issue)
    if (selected.length !== 1) throw Error('请用 --issue 指定交接文件中的一条批注 UUID')
    allowed = selected[0].allowedIds
  }
  // The pinned digest applies only to the original. Reuse the same bindings for the revision.
  const mapping = manifest && { ...manifest }
  if (mapping) delete mapping.modelSha256
  const revised = await inspectModel(await readFile(after), mapping)
  return compareModels(model, revised, allowed)
}
