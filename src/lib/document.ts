import { isMap, isScalar, isSeq, parseDocument, visit } from 'yaml'

export interface Fields { title: string; description: string; tags: string[] }
const keys = ['title', 'description', 'tags'] as const
const newline = /\r\n?|\n/g
export const normalize = (value: string) => value.replace(newline, '\n')

export interface Draft {
  body: string
  fields: Fields
  original: string
  issue?: string
}

function split(original: string) {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = original.slice(bom.length)
  const eol = text.match(/\r\n?|\n/)?.[0] ?? '\n'
  const open = /^---[ \t]*(?:\r\n?|\n)/.exec(text)?.[0]
  if (!open) return { bom, eol, open: '', yaml: '', close: '', body: text }
  const rest = text.slice(open.length)
  const end = /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/m.exec(rest)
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

export function loadDocument(original: string): Draft {
  try {
    const { yaml, body } = split(original)
    return { body: normalize(body), fields: attributes(yaml).fields, original }
  } catch (error) {
    return { original, fields: { title: '', description: '', tags: [] }, body: normalize(original), issue: String(error) }
  }
}

function editFields(yaml: string, fields: Fields, eol: string) {
  const { parsed, fields: prior } = attributes(yaml)
  const edits: { start: number; end: number; value: string }[] = []
  let added = ''
  for (const key of keys) {
    const value = JSON.stringify(fields[key])
    if (value === JSON.stringify(prior[key])) continue
    const node = parsed.get(key, true)
    if (!node) {
      if (isMap(parsed.contents) && parsed.contents.flow) throw new Error('请在原始文件中给行内 YAML 对象添加属性。')
      added += key + ': ' + value + eol
      continue
    }
    // Replacing a sequence also replaces the anchors and explicit tags of its entries.
    if ((!isScalar(node) && !isSeq(node)) || !node.range || node.anchor || node.tag ||
      (isSeq(node) && node.items.some(item => isScalar(item) && (item.anchor || item.tag)))) {
      throw new Error(`${key} 含特殊 YAML 标记，请撤销该属性的修改后在原始文件中编辑。`)
    }
    // Patch only the value range. Unknown fields, quoting, directives and surrounding comments stay intact.
    const [start, end] = node.range
    const suffix = yaml.slice(start, end).match(/(?:\r\n?|\n)$/)?.[0] ?? ''
    const pad = yaml[start - 1] === ':' ? ' ' : ''
    edits.push({ start, end, value: pad + value + suffix })
  }
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start))
    yaml = yaml.slice(0, start) + value + yaml.slice(end)
  const result = yaml + added
  if (JSON.stringify(attributes(result).fields) !== JSON.stringify(fields))
    throw new Error('无法安全修改属性，请使用原始文件。')
  return result
}

export function serialize(draft: Draft): string {
  if (draft.issue) throw new Error('请先修复原始文件中的 YAML。')
  const { bom, open, yaml, close, body, eol } = split(draft.original)
  const header = editFields(yaml, draft.fields, eol)
  const text = normalize(body) === draft.body ? body : draft.body.replaceAll('\n', eol)
  if (!open && !header) return bom + text
  const end = close || '---' + eol
  return bom + (open || '---' + eol) + header + end + (text && !/[\r\n]$/.test(end) ? eol : '') + text
}

export function derivedTitle(body: string) {
  for (const line of body.split('\n', 100)) {
    const text = line.trim()
    if (!text || /^(?:```|~~~|---|\*\*\*|<!--)/.test(text)) continue
    const title = text.replace(/^(?:#{1,6}|>|[-*+]|\d+\.)\s+/, '').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '').trim()
    if (title) return title.slice(0, 72)
  }
  return '未命名文档'
}
