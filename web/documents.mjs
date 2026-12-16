import { inspectModel } from '../src/model.mjs'
import { buildReview, createIssue, validateReview } from '../src/review.mjs'
import { failure } from '../src/errors.mjs'

/**
 * @typedef {ReturnType<typeof buildReview>} Review
 * @typedef {{review: Review, images: Map<string, Blob>}} ReviewData
 * @typedef {Awaited<ReturnType<typeof inspectModel>> & {name: string}} Model
 * @typedef {{keyOf(model: Model): string,
 *   read(model: Model): Promise<(ReviewData & {revision?: string}) | undefined>,
 *   write(model: Model, data: ReviewData, expected: string | null): Promise<string>}} Storage
 */

// A null revision means the first write must still check for a competing tab.
// Only an undefined revision denotes a page-local document.
/** @param {Storage} storage */
export function createDocuments(storage) {
  /** @type {Map<string, ReviewData>} */
  const temporary = new Map()
  /** @param {{options: {name:string, sample?:boolean}, bytes:ArrayBuffer, manifest: ReturnType<typeof import('../src/model.mjs').parseManifest> | null,
   *   project?: ReturnType<typeof import('./project.mjs').createProjectStorage>}} input */
  async function read({ options, bytes, manifest, project }) {
    const model = { ...(await inspectModel(bytes, manifest)), name: options.name }
    /** @type {(ReviewData & {revision?: string}) | undefined} */
    let saved = project ? undefined : temporary.get(storage.keyOf(model))
    let revision
    if (!saved) {
      try {
        saved = await (project ?? storage).read(model)
        revision = saved?.revision ?? null
      } catch (error) {
        if (project) throw error
        // Storage may be unavailable in private browsing. Keep validation outside
        // the catch so a corrupt record can never be replaced with an empty one.
      }
    }
    return {
      model,
      manifest,
      project,
      baseBytes: bytes,
      sampleBytes: options.sample ? bytes : null,
      review: saved ? validateReview(saved.review, model) : buildReview(model, []),
      images: saved?.images ?? new Map(),
      revision
    }
  }
  /** @param {Awaited<ReturnType<typeof read>>} document @param {ReviewData} data */
  async function write(document, { review, images }) {
    const { model, revision } = document
    const data = { review, images }
    if (revision !== undefined) {
      const next = await (document.project ?? storage).write(model, data, revision)
      return { ...document, ...data, revision: next }
    }
    const key = storage.keyOf(model)
    if (review.issues.length) temporary.set(key, data)
    else temporary.delete(key)
    return { ...document, ...data }
  }
  return {
    read,
    write,
    get hasTemporary() {
      return temporary.size > 0
    }
  }
}

export async function saveIssue(document, draft, { note, view, allowedIds }, capture) {
  const { previous, hit, id, ref } = draft
  const { issues } = document.review
  if (!previous && issues.length >= 200) throw failure('NOTE_LIMIT')
  // Replaying a hit focuses its part. Editing must retain the original selection,
  // which can be a different part or explicitly null in historical reviews.
  const selectedId = previous ? previous.selectedId : id
  const issue = createIssue({ previous, note, hit, selectedId, view, allowedIds, hasReference: !!ref })
  const next = previous ? issues.map((i) => (i.id === issue.id ? issue : i)) : [...issues, issue]
  const review = buildReview(document.model, next)
  const images = new Map(document.images)
  images.set(issue.image, await capture(hit))
  if (ref) images.set(issue.reference, ref)
  else if (previous?.reference) images.delete(previous.reference)
  return { review, images, active: issue.id }
}

export function deleteIssue(document, issue) {
  const images = new Map(document.images)
  images.delete(issue.image)
  images.delete(issue.reference)
  const review = buildReview(
    document.model,
    document.review.issues.filter((i) => i.id !== issue.id)
  )
  return { review, images }
}
