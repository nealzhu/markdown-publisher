import MarkdownIt from 'markdown-it'
import { fenceLanguage, highlightFence } from './code-highlight'
type Token = ReturnType<typeof markdown['parse']>[number]

const sourceMaps = new WeakMap<HTMLElement, HTMLElement[]>()
const markdown = new MarkdownIt({ html: false, linkify: false })
const elements = new Set(['p', 'blockquote', 'ol', 'ul', 'li', 'em', 'strong', 's',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

// Only fixed markup from this list crosses into the WebView. No HTML sink, URLs,
// token-supplied attributes, resource loads or interactive controls.
export function renderPreview(root: HTMLElement, source: string) {
  const fragment = document.createDocumentFragment()
  const marks: HTMLElement[] = []
  // Bound parsing work per block and per live update, even in generated Markdown.
  let remaining = 128 * 1024
  function append(tokens: Token[], parent: HTMLElement | DocumentFragment) {
    const stack = [parent]
    for (const token of tokens) {
      const host = stack[stack.length - 1]
      if (token.hidden) continue
      if (token.type === 'inline') { append(token.children ?? [], host); continue }
      if (token.nesting === -1) { if (stack.length > 1) stack.pop(); continue }
      let node: HTMLElement
      if (token.nesting === 1) {
        node = document.createElement(elements.has(token.tag) ? token.tag : 'span')
        if (token.type === 'link_open') node.className = 'reference'
        if (token.tag === 'ol') (node as HTMLOListElement).start = Number(token.attrGet('start') ?? 1)
        if (token.tag === 'th' || token.tag === 'td') {
          // Translate markdown-it's table alignment to fixed classes, never copy style attributes.
          const alignment = token.attrGet('style')
          if (alignment === 'text-align:center') node.className = 'align-center'
          if (alignment === 'text-align:right') node.className = 'align-right'
        }
        stack.push(node)
      } else if (token.type === 'fence' || token.type === 'code_block') {
        node = document.createElement('pre')
        const code = node.appendChild(document.createElement('code'))
        code.textContent = token.content
        const size = token.content.length
        if (token.info && size && size <= Math.min(remaining, 32 * 1024)) {
          const language = fenceLanguage(token.info)
          if (language) {
            remaining -= size
            void highlightFence(root, code, language, token.content)
          }
        }
      } else if (token.type === 'code_inline') {
        node = document.createElement('code')
        node.textContent = token.content
      } else if (token.type === 'image') {
        node = document.createElement('span')
        node.className = 'image-alt'
        node.textContent = '〔图片 · ' + (token.content || '无说明') + '〕'
      } else if (token.type === 'hr' || token.type === 'hardbreak') {
        node = document.createElement(token.type === 'hr' ? 'hr' : 'br')
      } else {
        host.append(token.type === 'softbreak' ? '\n' : token.content)
        continue
      }
      if (token.map) {
        node.dataset.line = String(token.map[0] + 1)
        marks.push(node)
      }
      host.append(node)
    }
  }
  append(markdown.parse(source, {}), fragment)
  root.replaceChildren(fragment)
  sourceMaps.set(root, marks)
}

export function clearPreview(root: HTMLElement) {
  sourceMaps.delete(root)
  root.replaceChildren()
}

export function followSource(root: HTMLElement, line: number, bottom: boolean) {
  if (bottom) { root.scrollTop = root.scrollHeight; return }
  const marks = sourceMaps.get(root) ?? root.querySelectorAll<HTMLElement>('[data-line]')
  let lo = 0, hi = marks.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (Number(marks[mid].dataset.line) <= line) lo = mid + 1
    else hi = mid
  }
  const block = marks[lo - 1]
  root.scrollTop = block && line > 1 ? block.offsetTop - 28 : 0
}
