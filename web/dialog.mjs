import { t } from './language.mjs'
const $ = (id) => document.getElementById(id)
function el(tag, cls = '', ...contents) {
  const item = document.createElement(tag)
  if (cls) item.className = cls
  item.append(...contents)
  return item
}
const button = (title, action, cls = '') => {
  const b = el('button', cls, title)
  b.onclick = action
  return b
}
const p = (text, cls = '') => el('p', cls, text)
const row = (...buttons) => el('div', 'actions-row', ...buttons)
const close = () => $('modal').close()
$('close').onclick = close
const disposers = []
function onDialogClose(dispose) {
  disposers.push(dispose)
}
function disposeDialog() {
  for (const dispose of disposers.splice(0)) dispose()
}
$('modal').onclose = () => {
  if ($('modal').open) return
  disposeDialog()
  $('dialog-body').replaceChildren()
}
function dialog(title, ...items) {
  disposeDialog()
  $('dialog-title').textContent = title
  $('dialog-body').replaceChildren(...items)
  $('dialog-body').scrollTop = 0
  if (!$('modal').open) $('modal').showModal()
}
function fileInput(accept, id) {
  const f = el('input')
  f.id = id
  f.type = 'file'
  f.accept = accept
  return f
}
function field(title, input) {
  const label = el('label', '', title)
  if (input.type === 'file') {
    input.hidden = true
    const choose = button(t('chooseFile'), () => input.click())
    choose.id = input.id + '-choose'
    const name = el('span', 'muted', t('noFile'))
    name.id = input.id + '-name'
    name.setAttribute('aria-live', 'polite')
    choose.setAttribute('aria-describedby', name.id)
    input.onchange = () => {
      name.textContent = input.files[0]?.name || t('noFile')
    }
    label.htmlFor = choose.id
    return [label, el('div', 'file-picker', choose, name, input)]
  }
  label.htmlFor = input.id
  return [label, input]
}

export { $, el, button, p, row, close, dialog, fileInput, field, onDialogClose }
