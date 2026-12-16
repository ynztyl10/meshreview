/** @typedef {'zh'|'en'} Language */
/** @typedef {{zh:string, en:string | [string,string]}} Message */

/** Normalize one preference without overriding lower-priority choices.
 * @param {unknown} choice
 * @returns {Language | undefined}
 */
export function supportedLanguage(choice) {
  if (typeof choice !== 'string') return
  try {
    const { language } = new Intl.Locale(choice.trim().replaceAll('_', '-'))
    if (language === 'zh' || language === 'en') return language
  } catch {
    /* Ignore malformed preferences and try the next one. */
  }
}

/** Apply the Chinese default only after exhausting all preferences.
 * @param {unknown[]} choices
 * @returns {Language}
 */
export function languageOf(...choices) {
  for (const choice of choices) {
    const language = supportedLanguage(choice)
    if (language) return language
  }
  return 'zh'
}

/** @param {Message} entry @param {Language} language @param {Record<string,number|string>} [values] */
export function message(entry, language, values = {}) {
  const text = entry[language]
  const template = typeof text === 'string' ? text : text[values.count === 1 ? 0 : 1]
  // One pass only. A file name or a comment can itself contain {tokens} or $&.
  return template.replace(/\{(\w+)\}/g, (token, key) =>
    Object.hasOwn(values, key) ? String(values[key]) : token
  )
}
