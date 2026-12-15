import { inspectModel } from './model.mjs'
import { compareModels } from './diff.mjs'

// Only the base is pinned. A candidate must still satisfy all original part bindings.
export async function inspectRevision(base, manifest, bytes, allowedIds) {
  const bindings = manifest && { ...manifest }
  if (bindings) delete bindings.modelSha256
  const after = await inspectModel(bytes, bindings)
  const diff = await compareModels(base, after, allowedIds)
  return { after, diff }
}
