import { isMap, isScalar, isSeq, parseDocument, visit } from 'yaml'
import MarkdownIt from 'markdown-it'

export interface Fields { title: string; description: string; tags: string[] }
const keys = ['title', 'description', 'tags'] as const
const newline = /\r\n?|\n/g
export const normalize = (value: string) => value.replace(newline, '\n')

export interface Draft {
  body: string
  fields: Fields
  original: string
  issue?: string
  literal?: boolean
}

// A leading rule alone is not evidence of metadata. Keep suspected broken mappings
// behind the raw editor, including unknown keys, flow maps and misplaced delimiters.
function looksLikeYaml(source: string) {
  const mapping = /^[ \t]*[^#\s][^\r\n]*:(?:\s|$)/m
  const suspiciousKey = /^[ \t]*(?:(?:title|description|tags)(?:\s|:|$)|[\w.-]+:(?!\/\/))/m
  const yamlMarker = /^[ \t]*(?:[{}&%?]|!(?!\[)|\[(?![^\r\n]*\]\())/m
  return mapping.test(source) || suspiciousKey.test(source) || yamlMarker.test(source)
}

function split(original: string, literal = false) {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = original.slice(bom.length)
  const eol = text.match(/\r\n?|\n/)?.[0] ?? '\n'
  const plain = { bom, eol, open: '', yaml: '', close: '', body: text }
  const open = !literal && /^---[ \t]*(?:\r\n?|\n)/.exec(text)?.[0]
  if (!open) return plain
  const rest = text.slice(open.length)
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/m.exec(rest)
  if (!looksLikeYaml(rest.slice(0, end?.index))) return plain
  if (!end) throw new Error('缺少 YAML 结束分隔符，请检查文件开头的 ---。')
  return { bom, eol, open, yaml: rest.slice(0, end.index), close: end[0], body: rest.slice(end.index + end[0].length) }
}

function attributes(yaml: string) {
  const parsed = parseDocument(yaml, { prettyErrors: true })
  if (parsed.errors.length) throw new Error(parsed.errors[0].message)
  if (parsed.contents && !isMap(parsed.contents)) throw new Error('文档属性需要是 YAML 键值对。')
  // parseDocument accepts unresolved aliases. Check references without expanding the alias graph.
  const anchors = new Set<string>()
  visit(parsed, {
    Value(_, node) { if (node.anchor) anchors.add(node.anchor) },
    Alias(_, node) {
      if (!anchors.has(node.source)) throw new Error(`找不到 YAML 锚点 &${node.source}，请检查原始文件。`)
    },
  })
  const fields: Fields = { title: '', description: '', tags: [] }
  for (const key of keys) {
    const node = parsed.get(key, true)
    if (node == null || (isScalar(node) && node.value == null)) continue
    if (key === 'tags') {
      if (!isSeq(node) || !node.items.every(item => isScalar(item) && typeof item.value === 'string'))
        throw new Error('tags 需要是字符串列表，请在原始文件中检查。')
      fields.tags = node.items.map(item => isScalar(item) ? String(item.value) : '')
    } else {
      if (!isScalar(node) || typeof node.value !== 'string') throw new Error(`${key} 需要是文本，请在原始文件中检查。`)
      fields[key] = node.value
    }
  }
  return { parsed, fields }
}

export function loadDocument(original: string, mode: 'auto' | 'markdown' = 'auto'): Draft {
  try {
    const literal = mode === 'markdown'
    const { yaml, body } = split(original, literal)
    return { body: normalize(body), fields: attributes(yaml).fields, original, literal }
  } catch (error) {
    return { original, fields: { title: '', description: '', tags: [] }, body: normalize(original), issue: String(error) }
  }
}

export class ProtectedFieldsError extends Error {}

function protectedKeys({ parsed, fields: prior }: ReturnType<typeof attributes>, fields: Fields) {
  return keys.filter(key => {
    if (JSON.stringify(fields[key]) === JSON.stringify(prior[key])) return false
    const node = parsed.get(key, true)
    // An explicit key without a value ("? title") exists but has no range to patch.
    if (!node) return parsed.has(key) || (isMap(parsed.contents) && parsed.contents.flow)
    // Replacing a sequence would also drop anchors and explicit types on its entries.
    return (!isScalar(node) && !isSeq(node)) || !node.range || node.anchor || node.tag ||
      (isSeq(node) && node.items.some(item => isScalar(item) && (item.anchor || item.tag)))
  })
}

export function restoreProtected(draft: Draft) {
  const original = attributes(split(draft.original, draft.literal).yaml)
  const locked = protectedKeys(original, draft.fields)
  if (!locked.length) return
  const fields = { ...draft.fields }
  for (const key of locked) Object.assign(fields, { [key]: original.fields[key] })
  return { keys: locked, fields }
}

function mappingIndent(yaml: string, parsed: ReturnType<typeof attributes>['parsed']) {
  if (!parsed.contents) return ''
  const start = parsed.contents.range?.[0]
  if (start !== undefined) {
    const prefix = yaml.slice(yaml.lastIndexOf('\n', start - 1) + 1, start)
    if (/^ *$/.test(prefix)) return prefix
  }
  throw new Error('无法确定 YAML 顶层缩进，请打开原始文件确认属性。')
}

function editFields(yaml: string, fields: Fields, eol: string) {
  const original = attributes(yaml)
  const { parsed, fields: prior } = original
  const locked = protectedKeys(original, fields)
  if (locked.length) throw new ProtectedFieldsError(`${locked.join('、')} 涉及特殊 YAML 标记、无值键或行内映射。请打开原始文件恢复受保护属性，正文和其他修改会保留。`)
  const edits: { start: number; end: number; value: string }[] = []
  let added = ''
  for (const key of keys) {
    const value = JSON.stringify(fields[key])
    if (value === JSON.stringify(prior[key])) continue
    const node = parsed.get(key, true)
    if (!node) {
      added += mappingIndent(yaml, parsed) + key + ': ' + value + eol
      continue
    }
    if ((!isScalar(node) && !isSeq(node)) || !node.range) throw new Error('无法安全修改属性。')
    // Patch only the value range. Unknown fields, quoting, directives and surrounding comments stay intact.
    const [start, end] = node.range
    const previous = yaml.slice(start, end)
    // An empty block scalar's range includes its header comment and blank lines.
    const suffix = isScalar(node) && node.value === '' && /^[|>]/.test(previous)
      ? previous.replace(/^\S+/, '')
      : previous.match(/(?:\r\n?|\n)$/)?.[0] ?? ''
    const pad = yaml[start - 1] === ':' ? ' ' : ''
    // Empty scalars can have a zero-width range immediately before the comment.
    const gap = start === end && yaml[end] === '#' ? ' ' : ''
    edits.push({ start, end, value: pad + value + gap + suffix })
  }
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start))
    yaml = yaml.slice(0, start) + value + yaml.slice(end)
  const result = yaml + added
  if (JSON.stringify(attributes(result).fields) !== JSON.stringify(fields))
    throw new Error('无法安全修改属性，请使用原始文件。')
  return result
}

function assemble({ bom, open, close, body, eol }: ReturnType<typeof split>, header: string, currentBody: string) {
  const text = normalize(body) === currentBody ? body : currentBody.replaceAll('\n', eol)
  if (!open && !header) return bom + text
  const end = close || '---' + eol
  return bom + (open || '---' + eol) + header + end + (text && !/[\r\n]$/.test(end) ? eol : '') + text
}

export function serialize(draft: Draft): string {
  if (draft.issue) throw new Error('请先修复原始文件中的 YAML。')
  const parts = split(draft.original, draft.literal)
  return assemble(parts, editFields(parts.yaml, draft.fields, parts.eol), draft.body)
}

export function rawSnapshot(draft: Draft) {
  if (draft.issue) return { source: draft.original }
  try {
    const recovery = restoreProtected(draft)
    const source = serialize(recovery ? { ...draft, fields: recovery.fields } : draft)
    return { source, recovery }
  } catch {
    // Never retry the failing writer to get back to the original header.
    const parts = split(draft.original, draft.literal)
    const fields = loadDocument(draft.original, draft.literal ? 'markdown' : 'auto').fields
    const changed = keys.filter(key => JSON.stringify(draft.fields[key]) !== JSON.stringify(fields[key]))
    return { source: assemble(parts, parts.yaml, draft.body), recovery: { keys: changed, fields } }
  }
}

// Re-open exactly what would be written before allowing any disk I/O. Text typed
// in the body must never silently turn into a new header on save.
export function saveSnapshot(draft: Draft) {
  const content = serialize(draft)
  const { title, description, tags } = draft.fields
  const literal = draft.literal && !title && !description && !tags.length
  const next = loadDocument(content, literal ? 'markdown' : 'auto')
  if (next.issue || next.body !== draft.body)
    throw new Error('开头可能是 YAML。请打开原始文件，确认属性或选择整篇按正文编辑。')
  return next
}

// Parse only a bounded prefix. HTML recognition is for skipping comments here,
// never for rendering. The preview retains its independent HTML-disabled parser.
const titleParser = new MarkdownIt({ html: true, linkify: false })
export const titleLimit = 4096

export function derivedTitle(body: string) {
  let afterImage = false
  for (const block of titleParser.parse(body.slice(0, titleLimit), {})) {
    if (block.type !== 'inline') continue
    let line = ''
    let image = false
    function candidate() {
      const value = line.trim().replace(/\s+/g, ' ')
      const caption = afterImage && /^(?:图注|图片说明|图\s*\d*)\s*[:：]/.test(value)
      afterImage = image
      line = ''
      image = false
      return caption ? '' : value
    }
    for (const token of block.children ?? []) {
      if (token.type === 'text' || token.type === 'code_inline') line += token.content
      if (token.type === 'image') image = true
      if (token.type === 'softbreak' || token.type === 'hardbreak') {
        const text = candidate()
        if (text) return Array.from(text).slice(0, 72).join('')
      }
    }
    const text = candidate()
    if (text) return Array.from(text).slice(0, 72).join('')
  }
  return '未命名文档'
}
