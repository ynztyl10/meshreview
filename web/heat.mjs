import { failure, fromResponse } from '/src/errors.mjs'
import { describe, t, list, localize } from './language.mjs'
import { createViewer } from '/src/viewer.mjs'

const format = n => n === null ? t('notComparable') : String(Number(n.toPrecision(4)))
const palette = { unchanged:[.22,.31,.44], allowed:[.16,.82,.69], locked:[1,.39,.24], unknown:[.78,.57,.98] }

function measure(before, after, uncertain, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/src/heat-worker.mjs', { type:'module' })
    function stop() {
      worker.terminate()
      signal.removeEventListener('abort', cancel)
    }
    function cancel() { stop(); reject(signal.reason) }
    signal.addEventListener('abort', cancel, { once:true })
    worker.onerror = () => { stop(); reject(failure('WORKER_FAILED')) }
    worker.onmessage = ({ data }) => {
      stop()
      if (data.error) reject(fromResponse(data, 'WORKER_FAILED'))
      else resolve(data.map)
    }
    const transfer = [...before, ...after].flatMap(m => m.indices ?
      [m.positions.buffer, m.indices.buffer] : [m.positions.buffer])
    try { worker.postMessage({ before, after, uncertain }, transfer) }
    catch (error) { stop(); reject(error) }
  })
}

// The dialog owns one independent viewer. It always measures the assembled
// scene, even when a user has laid out or detached parts on the review stage.
export function heatPanel({ before, after, result, display, back }) {
  const node = document.createElement('div')
  node.className = 'heat'
  node.innerHTML = `
    <div class="heat-bar">
      <div class="group"><button data-side="after"><span data-i18n="revision"></span></button><button data-side="before"><span data-i18n="original"></span></button></div>
      <div class="group"><button data-mode="distance"><span data-i18n="distance"></span></button><button data-mode="scope"><span data-i18n="scope"></span></button></div>
      <button class="heat-fit"><span data-i18n="resetView"></span></button>
    </div>
    <div class="heat-stage">
      <canvas data-i18n="heatCanvas:aria-label"></canvas>
      <output class="heat-readout"></output>
      <div class="heat-busy" role="status"><span data-i18n="measuring"></span></div>
    </div>
    <div class="heat-side">
      <span class="muted" data-i18n="peak"></span>
      <strong class="heat-max mono"></strong>
      <div class="heat-scale">
        <div class="heat-gradient"></div>
        <div class="heat-ends mono"><span>0</span><span class="heat-cap"></span></div>
        <label><span data-i18n="scale"></span><output></output><input type="range" min="1" max="100" value="100"></label>
      </div>
      <div class="heat-key" hidden><span data-i18n="inScope"></span><span data-i18n="outside"></span><span data-i18n="pending"></span></div>
      <div class="heat-note muted"></div>
      <div class="heat-head"><b></b><button class="link heat-only"><span data-i18n="onlyOutside"></span></button></div>
      <div class="heat-list"></div>
    </div>
    <div class="heat-foot"><span class="muted" data-i18n="heatHint"></span><button><span data-i18n="heatBack"></span></button></div>`
  localize(node)
  const find = s => node.querySelector(s)
  const all = s => [...node.querySelectorAll(s)]
  const abort = new AbortController()
  const busy = find('.heat-busy'), range = find('input'), only = find('.heat-only')
  const versions = { before, after }
  const changes = new Map(result.changed.map(c => [c.id, list(c.fields.map(f=>t(f)))]))
  const unexpected = new Set(result.unexpected), uncertain = new Set(result.uncertain)
  const scope = new Map(), unknown = new Map(), metrics = new Map(), rows = new Map()
  let viewer, paint, map, selection, isolated = false, side = 'after', mode = 'distance'
  const pressed = (b, on) => b.setAttribute('aria-pressed', String(on))
  const name = id => display(id) === id ? id : display(id) + ' · ' + id
  find('.heat-foot button').onclick = back
  function loading(message) {
    busy.hidden = !message
    busy.textContent = message || ''
    for (const b of all('.heat-bar button, .heat-side button, input')) b.disabled = !!message
    if (!message) range.disabled = !map.max
  }
  function select(id) {
    selection = id && (!isolated || unexpected.has(id)) ? id : null
    viewer.select(selection)
    for (const [key, row] of rows) pressed(row, key === selection)
    find('.heat-readout').hidden = !selection
    if (selection) {
      const label = name(selection) + ' · ' + format(metrics.get(selection).max)
      find('.heat-readout').textContent = label
      rows.get(selection)?.scrollIntoView({ block:'nearest' })
    }
  }
  function update() {
    const limit = map.max * range.value / 100
    for (const b of all('[data-side]')) pressed(b, b.dataset.side === side)
    for (const b of all('[data-mode]')) pressed(b, b.dataset.mode === mode)
    pressed(only, isolated)
    only.textContent = isolated ? t('all') : t('onlyOutside')
    find('.heat-scale').hidden = mode !== 'distance' || !map.max
    find('.heat-key').hidden = mode === 'distance'
    find('.heat-cap').textContent = map.max == null ? t('notComparable') : format(limit)
    find('label output').textContent = range.value + '%'
    const distanceHint = t(map.max == null?'noMatch':map.max===0?'noMovement':'distanceHint')
    find('.heat-note').textContent = mode==='scope'?t('scopeHint'):distanceHint+(unknown.size?' '+t('purple'):'')
    paint(limit, mode === 'distance' ? unknown : scope, isolated ? unexpected : null)
  }
  function describeSurface() {
    find('.heat-max').textContent = format(map.max)
    const changed = map.parts.filter(p => changes.has(p.id) || uncertain.has(p.id))
    changed.sort((a, b) => Number(unexpected.has(b.id)) - Number(unexpected.has(a.id)) || b.max - a.max)
    only.hidden = !unexpected.size
    find('.heat-head b').textContent = t(uncertain.size?'heatReview':'heatChanges',{count:changed.length})
    for (const { id, max, status } of map.parts) {
      metrics.set(id, { max, status })
      if (max === null) unknown.set(id, palette.unknown)
      scope.set(id, uncertain.has(id) ? palette.unknown : unexpected.has(id) ? palette.locked :
        changes.has(id) ? palette.allowed : palette.unchanged)
    }
    for (const { id, max, status } of changed) {
      const item = document.createElement('button')
      const tag = document.createElement('small')
      item.className = 'heat-item'
      item.dataset.id = id
      item.textContent = name(id)
      const reason = [changes.get(id), unexpected.has(id) && t('outside'), uncertain.has(id) && t('pending')]
      tag.textContent = reason.filter(Boolean).join(' · ') + ' · ' + format(max)
      if (unexpected.has(id) || uncertain.has(id)) tag.className = 'alert'
      item.append(tag)
      item.onclick = async () => {
        if (isolated && !unexpected.has(id)) { isolated = false; update() }
        if (status === 'added') await switchTo('after')
        if (status === 'removed') await switchTo('before')
        if (!abort.signal.aborted) select(selection === id ? null : id)
      }
      rows.set(id, item)
      find('.heat-list').append(item)
    }
  }
  function fail(error) {
    if (abort.signal.aborted) return
    loading(t('heatFailed')+' · ' + describe(error))
  }
  async function load(key) {
    const { bytes, model } = versions[key]
    await viewer.load(bytes, model.parts)
    abort.signal.throwIfAborted()
  }
  async function switchTo(key) {
    if (side === key) return
    loading(t('switching'))
    const view = viewer.snapshot()
    try {
      await load(key)
      side = key
      viewer.restore(view)
      paint = viewer.heatmap(map[key])
      update()
      select(null)
      loading()
    } catch (error) { fail(error) }
  }
  async function start() {
    loading(t('measuring'))
    try {
      viewer = createViewer(find('canvas'), {
        compareAgainst:before.frame, onPick: hit => { if (map) select(hit?.id) }
      })
      viewer.setBackground('dark')
      await load('after')
      map = await measure(before.surfaces(), viewer.surfaces(), result.uncertain, abort.signal)
      abort.signal.throwIfAborted()
      paint = viewer.heatmap(map.after)
      if (!map.max) mode = 'scope'
      describeSurface()
      for (const b of all('[data-side]')) b.onclick = () => switchTo(b.dataset.side)
      for (const b of all('[data-mode]')) b.onclick = () => { mode = b.dataset.mode; update() }
      find('.heat-fit').onclick = () => { viewer.reset(); select(null) }
      only.onclick = () => { isolated = !isolated; select(null); update() }
      range.oninput = update
      update()
      select(null)
      loading()
    } catch (error) { fail(error) }
  }
  return { node, start, dispose() { abort.abort(); viewer?.dispose() } }
}
