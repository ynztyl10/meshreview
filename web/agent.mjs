import { exportZip } from '/src/archive.mjs'
import { hash } from '/src/diff.mjs'
import { buildReview } from '/src/review.mjs'
import { read } from './storage.mjs'

// No capability or polling for ordinary workbenches or browser-picked models.
// Only an explicit user action sends a frozen snapshot of the current review.
export function connectAgent(boot, model, { dialog, p, button, row, close, notify, error, comparison }) {
  if (!boot || boot.modelSha256 !== model.modelSha256 || boot.manifestSha256 !== model.manifestSha256) return
  const bar = document.getElementById('agent'), send = document.getElementById('send')
  const status = bar.querySelector('span'), tab = document.getElementById('notes-tab')
  const abort = new AbortController()
  const { signal } = abort
  let review, images, savedRevision, state, digest, timer, checkOpen
  let offline = false, pending = false
  bar.hidden = false

  async function request(path, body, cursor) {
    const url = new URL(path, location.origin)
    if (url.origin !== location.origin || !url.pathname.startsWith('/agent/')) throw Error('会话链接无效')
    const headers = { 'X-MeshReview-Token':boot.token }
    if (body) headers['X-MeshReview-Cursor'] = String(cursor)
    const response = await fetch(url, {
      method:body ? 'POST' : 'GET', body, headers,
      redirect:'error', signal
    })
    if (!response.ok) {
      const reason = await response.json().catch(() => ({}))
      throw Error(reason.error || '会话不可用，请检查 MCP 连接')
    }
    return response
  }
  function proposal(item) {
    const original = review, submission = state.submission
    function expired(latest) {
      if (offline) return 'MCP 连接中断'
      if (latest.submission !== submission) return '批次已变更'
      if (original !== review) return '本地批注已变更'
      if (!latest.revisions.some(r => r.id === item.id && r.modelSha256 === item.modelSha256)) {
        return '修订已更新'
      }
    }
    comparison({
      id:item.id, name:item.name, sha:item.modelSha256,
      // Track the actual issue and file across the loading, summary and heatmap
      // dialogs. A new text reply changes the cursor but keeps this view valid.
      watch(invalidate) {
        checkOpen = () => {
          const reason = expired(state)
          if (reason) invalidate(reason)
        }
        return () => { checkOpen = null }
      },
      async arrayBuffer() {
        const bytes = await (await request(item.url)).arrayBuffer()
        if (await hash(bytes) !== item.modelSha256) throw Error('修订文件摘要不符')
        const latest = await (await request('/agent/state')).json()
        const reason = expired(latest)
        if (reason) throw Error(reason + '，请重新打开')
        return bytes
      }
    })
  }
  function display() {
    if (signal.aborted) return
    checkOpen?.()
    const active = !!state?.ids.length
    const matches = active && digest === state.zipSha256
    send.disabled = !state || pending || offline || (!review.issues.length && !active)
    send.textContent = pending ? '发送中…' : active ? '管理发送' : '发送给 Agent'
    status.textContent = offline ? 'MCP 连接中断' : !active ? 'MCP · 尚未发送' :
      matches ? '已发送 ' + state.ids.length + ' 条' : 'Agent 持有其他版本'
    tab.classList.toggle('has-reply', !!matches && !!(state.replies.length || state.revisions.length))
    for (const card of document.querySelectorAll('#notes .issue')) {
      card.querySelector('.responses')?.remove()
      if (!matches) continue
      const { id } = card.dataset
      const responses = document.createElement('div')
      responses.className = 'responses'
      for (const reply of state.replies.filter(r => r.id === id)) {
        responses.append(p('Agent · ' + reply.text))
      }
      const revision = state.revisions.find(r => r.id === id)
      if (revision && !offline) responses.append(button('对比修订版', () => proposal(revision), 'accent'))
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
      notify('Agent 已更新，请查看批注')
    }
    await refresh()
  }
  async function refresh() {
    const current = review
    if (state.ids.length && digest === undefined) {
      try {
        const zip = await exportZip(current, images)
        const value = await hash(await zip.arrayBuffer())
        if (review !== current || signal.aborted) return
        digest = value
      } catch { if (review === current) digest = null }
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
        if (current !== review) throw Error('批注已变化，请重新核对')
        const zip = await exportZip(clear ? buildReview(model, []) : current, files)
        // A peer tab can change permissions and attachments without contacting
        // the bridge. Verify the shared revision after preparing the ZIP, at
        // the point of dispatch. A withdrawal sends no local content.
        if (!clear && expected !== undefined) {
          const latest = await read(model)
          if ((latest?.revision ?? null) !== expected) throw Error('其他页面已修改批注，请刷新后重新核对')
        }
        if (current !== review || signal.aborted || offline) throw Error('状态已变化，请重新核对')
        const next = await (await request('/agent/issues', zip, cursor)).json()
        await update(next)
        notify(clear ? '已撤回当前批次' : '已发送至本次 MCP 会话')
      } catch (e) { if (!signal.aborted) error(e) }
      finally { pending = false; display() }
    }
    const list = current.issues.map((issue, n) =>
      p('#' + (n + 1) + '　' + (issue.allowedIds.length ? '允许修改 ' + issue.allowedIds.join('、') : '只读')))
    dialog('发送至本次 MCP 会话',
      p('发送全部已保存的批注、定位、授权、截图和参考图。连接的 Agent 可读取这些内容，其服务商可能在云端处理。'),
      ...(!boot.canPublish ? [p('当前会话可回复。回传模型需零件清单及启动参数 --root。')] : []),
      ...(active ? [p('重新发送或撤回将清空本批的回复和修订。Agent 已读取的内容无法收回。','alert')] : []),
      ...list, row(button('取消', close),
        ...(active ? [button('撤回本批', () => submit(true), 'danger')] : []),
        ...(list.length ? [button('确认发送 ' + list.length + ' 条', () => submit(false), 'primary')] : [])))
  }
  send.onclick = confirm
  return {
    sync(next, files, revision) {
      if (review !== next) digest = undefined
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
