import type { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight'

// Resolve only bundled parsers. A fence's info string is never an import path or a CSS class.
const languageNames = new Map<string, LanguageDescription>()
for (const language of languages) {
  for (const extension of language.extensions) languageNames.set(extension.toLowerCase(), language)
}
for (const language of languages) {
  for (const alias of language.alias) languageNames.set(alias, language)
}

export function fenceLanguage(info: string) {
  const hint = info.trim().split(/\s+/, 1)[0].toLowerCase().replace(/^language-/, '')
  // Markdown authors use "text" for plain output, even though .text is also a LaTeX extension.
  if (hint === 'text') return undefined
  return languageNames.get(hint)
}

const colors = tagHighlighter([
  { tag: [t.keyword, t.deleted, t.strong], class: 'code-keyword' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.variableName), t.macroName], class: 'code-function' },
  { tag: [t.string, t.regexp, t.inserted], class: 'code-string' },
  { tag: [t.literal, t.atom, t.null, t.unit, t.heading], class: 'code-value' },
  { tag: [t.typeName, t.className, t.namespace, t.emphasis], class: 'code-type' },
  { tag: [t.propertyName, t.tagName, t.link], class: 'code-property' },
  { tag: [t.comment, t.meta], class: 'code-comment' },
])

// Keep the original text visible during the first lazy load, or if parsing fails.
export async function highlightFence(root: HTMLElement, code: HTMLElement, language: LanguageDescription, source: string) {
  try {
    const { language: { parser } } = await language.load()
    if (!root.contains(code)) return // A newer preview replaced this block.
    const fragment = document.createDocumentFragment()
    let cursor = 0
    highlightTree(parser.parse(source), colors, (from, to, classes) => {
      if (from > cursor) fragment.append(source.slice(cursor, from))
      const span = document.createElement('span')
      span.className = classes
      span.textContent = source.slice(from, to)
      fragment.append(span)
      cursor = to
    })
    if (!cursor) return
    if (cursor < source.length) fragment.append(source.slice(cursor))
    code.replaceChildren(fragment)
  } catch {
    // A single malformed block must not prevent reading the rest of the document.
  }
}
