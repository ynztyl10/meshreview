import { $, el, button, p, row, close, dialog, fileInput, field, onDialogClose } from './dialog.mjs'
import { describe } from './language.mjs'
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
    const revised = clone('修订版', other.capture())
    if (demo) {
      // Keep the lens visible even if the live camera is behind the body.
      await other.load(sampleBytes, model.parts)
      if (active()) container.replaceChildren(clone('原版', other.capture()), revised)
    } else {
      container.replaceChildren(clone('原版', viewer.capture({ hideSelection: true })), revised)
    }
  } catch (e) {
    if (active()) container.replaceChildren(p('预览不可用 · ' + describe(e), 'alert'))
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
        if ($('modal').open)
          dialog(
            reason,
            p('已停止显示旧修订。请回到批注面板核对当前版本。'),
            row(button('回到批注', close, 'primary'))
          )
      })
    )
  }
  const scope = el('select')
  scope.id = 'scope'
  scope.add(new Option('全部锁定', ''))
  issues().forEach((i, n) =>
    scope.add(
      new Option(
        '#' + (n + 1) + '　' + (i.allowedIds.join('、') || '只读') + ' · ' + i.note.slice(0, 32),
        i.id
      )
    )
  )
  scope.value = proposal?.id || active || ''
  const file = fileInput('.glb', 'candidate-file')
  const check = button('检查改动', () => run(), 'primary')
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
      const names = {
        geometry: '几何',
        material: '材质',
        hierarchy: '层级',
        transform: '变换',
        added: '新增',
        removed: '移除'
      }
      const report = result.changed.map((c) => {
        const locked = result.unexpected.includes(c.id)
        const name = display(c.id)
        return p(
          (name === c.id ? '' : name + ' ') +
            c.id +
            ' · ' +
            c.fields.map((f) => names[f] || f).join('、') +
            (locked ? ' · 超出授权' : ''),
          locked ? 'alert' : ''
        )
      })
      if (result.uncertain.length) report.push(p('对应关系需复核　' + result.uncertain.join('、'), 'alert'))
      const pair = el('div', 'pair', p('正在生成同视角预览…'))
      const heat = () => {
        const panel = heatPanel({
          before: { model: base, bytes: baseBytes, surfaces: viewer.surfaces, frame: viewer.framing() },
          after: { model: after, bytes },
          result,
          back: summary
        })
        show('三维差异热力图', panel.node)
        onDialogClose(() => panel.dispose())
        panel.start()
      }
      const showHeat = button('三维热力图', heat, 'accent')
      showHeat.disabled = true
      const summary = () =>
        show(
          '对比结果 · ' + result.changed.length + (base.explicit ? ' 件变化' : ' 个节点变化'),
          p(
            demo
              ? '示例任务 · 只允许修改镜片 Glass@1'
              : base.name +
                  ' → ' +
                  candidate.name +
                  '　' +
                  (allowed.length ? '允许修改 ' + allowed.join('、') : '全部锁定')
          ),
          ...(report.length ? [pair] : []),
          p(
            !result.ok
              ? [
                  result.unexpected.length ? '有 ' + result.unexpected.length + ' 项超出授权' : '',
                  result.uncertain.length ? '有 ' + result.uncertain.length + ' 项需要复核' : ''
                ]
                  .filter(Boolean)
                  .join('，')
              : report.length
                ? '变更在授权范围内'
                : '未检测到零件变化',
            result.ok ? 'ok' : 'alert'
          ),
          ...report,
          p(
            base.explicit
              ? '此检查只核对修改范围，仍需人工确认修复效果。'
              : '无清单时仅比较网格节点，不能确认实体零件归属。'
          ),
          row(
            button('重新对比', () => openComparison(context)),
            ...(report.length ? [showHeat] : []),
            button('完成', close, 'primary')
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
          '无法核对版本',
          p(describe(e), 'alert'),
          row(button('重新选择', () => openComparison(context)))
        )
    } finally {
      check.disabled = false
    }
  }
  if (proposal) {
    check.disabled = true
    show('正在核对 Agent 修订版', p(proposal.name), check)
    return run()
  }
  dialog(
    '版本对比',
    p('将修订版与 ' + model.name + ' 对照。检查几何、材质、层级和变换。每次只采用一条批注的授权。'),
    ...field('修改范围', scope),
    ...field('修订版 GLB', file),
    row(check)
  )
  if (sampleBytes)
    $('dialog-body').append(
      el(
        'div',
        'demo',
        p('体验示例 · 只授权修改镜片'),
        row(
          button('只改镜片', () => run(false)),
          button('误改了外圈', () => run(true)),
          button('形变热力图', () => run('bulge'), 'accent')
        )
      )
    )
}
