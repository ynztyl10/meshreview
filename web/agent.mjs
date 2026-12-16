import { failure } from '/src/errors.mjs'
import { contentDigest, exportZip } from '/src/archive.mjs'
import { hash } from '/src/diff.mjs'
import { buildReview } from '/src/review.mjs'
import { dialog, p, button, row, close } from './dialog.mjs'
import { describe, t, list } from './language.mjs'
import { createAgentRequest } from './transport.mjs'

// No capability or polling for ordinary workbenches or browser-picked models.
// Only an explicit user action sends a frozen snapshot of the current review.
export function connectAgent(boot, model, { notify, error, comparison, project, storage }) {
  if (!boot || boot.modelSha256 !== model.modelSha256 || boot.manifestSha256 !== model.manifestSha256) return
  const bar = document.getElementById('agent'), send = document.getElementById('send')
  const status = bar.querySelector('span'), tab = document.getElementById('notes-tab')
  const abort = new AbortController()
  const { signal } = abort
  let review, images, savedRevision, state, digest, timer, checkOpen
  let offline = false, pending = false
  bar.hidden = false

  const request = createAgentRequest(boot.token, signal)
  function proposal(item) {
    const original = review, submission = state.submission
    function expired(latest) {
      if (offline) return failure('AGENT_DISCONNECTED')
      if (latest.submission !== submission) return failure('SUBMISSION_CHANGED')
      if (original !== review) return failure('LOCAL_REVIEW_CHANGED')
      if (!latest.revisions.some(r => r.id === item.id && r.modelSha256 === item.modelSha256)) {
        return failure('REVISION_UPDATED')
      }
    }
    comparison({
      id:item.id, name:item.name, sha:item.modelSha256,
      // Track the actual issue and file across the loading, summary and heatmap
      // dialogs. A new text reply changes the cursor but keeps this view valid.
      watch(invalidate) {
        checkOpen = () => {
          const reason = expired(state)
          if (reason) invalidate(describe(reason))
        }
        return () => { checkOpen = null }
      },
      async arrayBuffer() {
        const bytes = await (await request(item.url)).arrayBuffer()
        if (await hash(bytes) !== item.modelSha256) throw failure('REVISION_DIGEST')
        const latest = await (await request('/agent/state')).json()
        const reason = expired(latest)
        if (reason) throw reason
        return bytes
      }
    })
  }
  function display() {
    if (signal.aborted) return
    checkOpen?.()
    const active = !!state?.ids.length
    const matches = active && !!digest && digest === (state.contentSha256 ?? state.zipSha256)
    send.disabled = !state || pending || offline || (!review.issues.length && !active)
    send.textContent = pending ? t('sending') : active ? t('manage') : t('send')
    status.textContent = offline ? describe(failure('AGENT_DISCONNECTED')) : !active ? t('notSent') :
      matches ? t('sent',{count:state.ids.length}) : t('different')
    tab.classList.toggle('has-reply', !!matches && !!(state.replies.length || state.revisions.length))
    for (const card of document.querySelectorAll('#notes .issue')) {
      card.querySelector('.responses')?.remove()
      if (!matches) continue
      const { id } = card.dataset
      const responses = document.createElement('div')
      responses.className = 'responses'
      for (const reply of state.replies.filter(r => r.id === id)) {
        responses.append(p(t('agentReply',{text:reply.text})))
      }
      const revision = state.revisions.find(r => r.id === id)
      if (revision && !offline) responses.append(button(t('compareAgent'), () => proposal(revision), 'accent'))
      if (responses.childElementCount) card.append(responses)
    }
  }
  async function update(next) {
    if (signal.aborted || next.cursor < (state?.cursor ?? 0)) return
    // Only a current response from the bridge can restore the connection.
    offline = false
    const previous = state
    state = next
    if (previous && previous.submission === next.submission && previous.cursor !== next.cursor) {
      notify(t('agentUpdate'))
    }
    await refresh()
  }
  async function refresh() {
    const current = review, files = images
    if (state.ids.length && digest === undefined) {
      try {
        // Older bridges expose only the checksum of the original Chinese ZIP.
        let value
        if (state.contentSha256) value = await contentDigest(current, files)
        else {
          const zip = await exportZip(current, files)
          value = await hash(await zip.arrayBuffer())
        }
        if (review !== current || files !== images || signal.aborted) return
        digest = value
      } catch { if (review === current && files === images) digest = null }
    }
    display()
  }
  async function poll() {
    try {
      const latest = await (await request('/agent/state')).json()
      if (offline || latest.cursor !== state?.cursor) await update(latest)
    } catch {
      offline = true
      display()
    }
    if (!signal.aborted) timer = setTimeout(poll, document.hidden ? 5000 : 1400)
  }
  function confirm() {
    const current = review, files = images, cursor = state.cursor, expected = savedRevision
    const active = !!state?.ids.length
    async function submit(clear) {
      pending = true
      close()
      display()
      try {
        if (current !== review) throw failure('REVIEW_CHANGED')
        const zip = await exportZip(clear ? buildReview(model, []) : current, files)
        // A peer tab can change permissions and attachments without contacting
        // the bridge. Verify the shared revision after preparing the ZIP, at
        // the point of dispatch. A withdrawal sends no local content.
        if (!clear && expected !== undefined) {
          const latest = project ? await project.revision() : (await storage.read(model))?.revision ?? null
          if (latest !== expected) throw failure('STALE_REVIEW')
        }
        if (current !== review || signal.aborted || offline) throw failure('STATE_CHANGED')
        const next = await (await request('/agent/issues', zip, cursor, project && !clear ? expected : undefined)).json()
        await update(next)
        if (signal.aborted) return
        notify(clear ? t('withdrawn') : t('submitted'))
      } catch (e) { if (!signal.aborted) error(e) }
      finally { pending = false; display() }
    }
    const summary = current.issues.map((issue, n) =>
      p('#' + (n + 1) + ' · ' + (issue.allowedIds.length ? t('allowed',{ids:list(issue.allowedIds)}) : t('readOnly'))))
    dialog(t('sendTitle'),
      p(t('sendInfo')),
      ...(!boot.canPublish ? [p(t('replyOnly'))] : []),
      ...(active ? [p(t('resendInfo'),'alert')] : []),
      ...summary, row(button(t('cancel'), close),
        ...(active ? [button(t('withdraw'), () => submit(true), 'danger')] : []),
        ...(summary.length ? [button(t('confirmSend',{count:summary.length}), () => submit(false), 'primary')] : [])))
  }
  send.onclick = confirm
  return {
    refreshLabels: display,
    sync(next, files, revision) {
      if (review !== next || images !== files) digest = undefined
      const first = !review
      review = next
      images = files
      savedRevision = revision
      display()
      if (first) poll()
      else if (state) refresh()
    },
    dispose() {
      abort.abort()
      clearTimeout(timer)
      bar.hidden = true
      send.onclick = null
      tab.classList.remove('has-reply')
    }
  }
}
