import { $, el, button, p, row, close, dialog, fileInput, field, onDialogClose } from './dialog.mjs'
import { describe, t, list } from './language.mjs'
import { createViewer } from '/src/viewer.mjs'
import { inspectRevision } from '/src/revision.mjs'
import { recolorPocket, reshapePocket } from '/src/demo.mjs'
import { heatPanel } from './heat.mjs'

// Render the candidate in isolation. The live camera, selection and annotations
// remain bound to the original even if the revision fails to render.
async function previewPair({ viewer, model, sampleBytes }, container, bytes, after, demo) {
  const source = $('model')
  const canvas = el('canvas', 'comparison-renderer')
  canvas.style.width = source.clientWidth + 'px'
  canvas.style.height = source.clientHeight + 'px'
  document.body.append(canvas)
  let other
  const active = () => $('modal').open && container.isConnected && canvas.isConnected
  function release() {
    canvas.remove()
    other?.dispose()
    other = null
  }
  onDialogClose(release)
  try {
    const state = viewer.snapshot()
    other = createViewer(canvas)
    await other.load(bytes, after.parts)
    if (!active()) return
    if (demo) other.setBackground(state.background)
    else other.restore(state)
    const clone = (title, rendered) => {
      const copy = el('canvas')
      copy.width = rendered.width
      copy.height = rendered.height
      copy.getContext('2d').drawImage(rendered, 0, 0)
      return el('div', '', el('span', 'muted', title), copy)
    }
    const revised = clone(t('revision'), other.capture())
    if (demo) {
      // Keep the lens visible even if the live camera is behind the body.
      await other.load(sampleBytes, model.parts)
      if (active()) container.replaceChildren(clone(t('original'), other.capture()), revised)
    } else {
      container.replaceChildren(clone(t('original'), viewer.capture({ hideSelection: true })), revised)
    }
  } catch (e) {
    if (active()) container.replaceChildren(p(t('previewFailed') + ' · ' + describe(e), 'alert'))
  } finally {
    release()
  }
}
export function openComparison(context, proposal) {
  const { viewer, model, manifest, baseBytes, sampleBytes, active, issues, display } = context
  function show(title, ...items) {
    if (!proposal) return dialog(title, ...items)
    dialog(title + ' · ' + proposal.sha.slice(0, 8), ...items)
    onDialogClose(
      proposal.watch((reason) => {
        if ($('modal').open) dialog(reason, p(t('expired')), row(button(t('backNotes'), close, 'primary')))
      })
    )
  }
  const scope = el('select')
  scope.id = 'scope'
  scope.add(new Option(t('allLocked'), ''))
  issues().forEach((i, n) =>
    scope.add(
      new Option(
        '#' + (n + 1) + ' · ' + (list(i.allowedIds) || t('readOnly')) + ' · ' + i.note.slice(0, 32),
        i.id
      )
    )
  )
  scope.value = proposal?.id || active || ''
  const file = fileInput('.glb', 'candidate-file')
  const check = button(t('check'), () => run(), 'primary')
  async function run(example) {
    const demo = example !== undefined
    if (!demo && !proposal && !file.files.length) {
      file.click()
      return
    }
    const base = model,
      candidate = proposal || file.files[0],
      issue = issues().find((i) => i.id === scope.value)
    const allowed = demo ? ['Glass@1'] : issue?.allowedIds || []
    check.disabled = true
    try {
      const bytes =
        example === 'bulge'
          ? reshapePocket(sampleBytes)
          : demo
            ? recolorPocket(sampleBytes, example)
            : await candidate.arrayBuffer()
      const { after, diff: result } = await inspectRevision(base, manifest, bytes, allowed)
      if (!$('modal').open || !check.isConnected) return
      const report = result.changed.map((c) => {
        const locked = result.unexpected.includes(c.id)
        const name = display(c.id)
        return p(
          (name === c.id ? '' : name + ' ') +
            c.id +
            ' · ' +
            list(c.fields.map((f) => t(f))) +
            (locked ? ' · ' + t('outside') : ''),
          locked ? 'alert' : ''
        )
      })
      if (result.uncertain.length) report.push(p(t('uncertain', { ids: list(result.uncertain) }), 'alert'))
      const pair = el('div', 'pair', p(t('previewLoading')))
      const heat = () => {
        const panel = heatPanel({
          before: { model: base, bytes: baseBytes, surfaces: viewer.surfaces, frame: viewer.framing() },
          after: { model: after, bytes },
          result,
          display,
          back: summary
        })
        show(t('heatTitle'), panel.node)
        onDialogClose(() => panel.dispose())
        panel.start()
      }
      const showHeat = button(t('heat'), heat, 'accent')
      showHeat.disabled = true
      const summary = () =>
        show(
          t(base.explicit ? 'partsChanged' : 'nodesChanged', { count: result.changed.length }),
          p(
            demo
              ? t('demoTask')
              : base.name +
                  ' → ' +
                  candidate.name +
                  ' · ' +
                  (allowed.length ? t('allowed', { ids: list(allowed) }) : t('allLocked'))
          ),
          ...(report.length ? [pair] : []),
          p(
            !result.ok
              ? [
                  result.unexpected.length ? t('outsideCount', { count: result.unexpected.length }) : '',
                  result.uncertain.length ? t('reviewCount', { count: result.uncertain.length }) : ''
                ]
                  .filter(Boolean)
                  .join(' · ')
              : report.length
                ? t('within')
                : t(base.explicit ? 'noChanges' : 'noNodeChanges'),
            result.ok ? 'ok' : 'alert'
          ),
          ...report,
          p(base.explicit ? t('checkHint') : t('nodeCheckHint')),
          row(
            button(t('again'), () => openComparison(context)),
            ...(report.length ? [showHeat] : []),
            button(t('done'), close, 'primary')
          )
        )
      summary()
      if (report.length) {
        await previewPair(context, pair, bytes, after, demo)
        if (!pair.isConnected || !$('modal').open) return
        showHeat.disabled = false
        if (example === 'bulge') heat()
      }
    } catch (e) {
      if (check.isConnected && $('modal').open)
        dialog(
          t('compareFailed'),
          p(describe(e), 'alert'),
          row(button(t('retry'), () => openComparison(context)))
        )
    } finally {
      check.disabled = false
    }
  }
  if (proposal) {
    check.disabled = true
    show(t('checking'), p(proposal.name), check)
    return run()
  }
  dialog(
    t('compare'),
    p(t('compareHelp', { name: model.name })),
    ...field(t('scope'), scope),
    ...field(t('revisionGlb'), file),
    row(check)
  )
  if (sampleBytes)
    $('dialog-body').append(
      el(
        'div',
        'demo',
        p(t('demo')),
        row(
          button(t('lensOnly'), () => run(false)),
          button(t('extraRing'), () => run(true)),
          button(t('bulge'), () => run('bulge'), 'accent')
        )
      )
    )
}
