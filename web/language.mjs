import { errorPayload } from '../src/errors.mjs'
import { languageOf, message } from '../src/locale.mjs'
import { messages } from './messages.mjs'

const preference = 'meshreview.language'
function savedLanguage() {
  try {
    return localStorage.getItem(preference)
  } catch {
    return null
  }
}
export let language = languageOf(
  new URL(location.href).searchParams.get('lang'),
  savedLanguage(),
  document.documentElement.dataset.language,
  ...(navigator.languages ?? [navigator.language])
)
/** @typedef {keyof typeof messages} Key */
/** @param {Key} key @param {Record<string,string|number>} [values] */
export function t(key, values) {
  return message(messages[key], language, values)
}
/** @param {string[]} values */
export function list(values) {
  return values.join(language === 'en' ? ', ' : '、')
}

/** @param {unknown} error */
export function describe(error) {
  if (error instanceof DOMException) {
    if (['QuotaExceededError', 'SecurityError', 'AbortError', 'UnknownError'].includes(error.name))
      return t('storageError')
    if (error.name === 'InvalidStateError' || error.name === 'EncodingError') return t('imageFailed')
  }
  if (error instanceof TypeError && /fetch/i.test(error.message)) return t('requestFailed')
  return errorPayload(error, language).error
}

/** Translate only trusted template nodes. Model labels and user content are never translation keys.
 * @param {ParentNode} root
 */
export function localize(root) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    for (const binding of (element.getAttribute('data-i18n') ?? '').split(' ')) {
      const [key, attr] = binding.split(':')
      const text = t(/** @type {Key} */ (key))
      if (attr)
        element.setAttribute(
          attr,
          text +
            (attr === 'title' && element.hasAttribute('data-shortcut')
              ? ' (' + element.getAttribute('data-shortcut') + ')'
              : '')
        )
      else element.textContent = text
    }
  }
}
/** @param {HTMLSelectElement} selector @param {()=>void} refresh */
export function initLanguage(selector, refresh) {
  function apply() {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
    selector.value = language
    localize(document)
  }
  apply()
  selector.onchange = () => {
    language = languageOf(selector.value)
    try {
      localStorage.setItem(preference, language)
    } catch {
      /* Optional on restricted origins. */
    }
    const url = new URL(location.href)
    url.searchParams.set('lang', language)
    try {
      history.replaceState(history.state, '', url)
    } catch {
      /* A restricted frame can still switch language in memory. */
    }
    apply()
    refresh()
  }
}
