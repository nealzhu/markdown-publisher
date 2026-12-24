import { describe, expect, it } from 'vitest'
import { derivedTitle, loadDocument, rawSnapshot, serialize, saveSnapshot, ProtectedFieldsError, restoreProtected } from '../src/lib/document'

describe('Markdown on disk', () => {
  it.each([
    '', '无标题\n正文', '\uFEFF# 标题\r\n\n正文\r\n',
    '\uFEFF---   \r\n# 注释\r\nx: 2024-03-01\r\ntitle: "原样"\r\n---\r\n正文\r\n',
    '---\n---', '---\ntags: [a, "b, c"]\n...\nexample',
    '---\ncustom: &p {x: 1}\nother: *p\n---\n',
  ])('round trips bytes for %j', text => expect(serialize(loadDocument(text))).toBe(text))

  it('keeps metadata out of the body, preserving unknown fields byte-for-byte', () => {
    const header = '\uFEFF---\r\nitem: { foo: 1 } # note\r\ntitle: old # 标题\r\ntags: [x, y]\r\n---\r\n'
    const document = loadDocument(header + 'a\r\n')
    expect(document.body).toBe('a\n')
    document.body = 'b\nc'
    expect(serialize(document)).toBe(header + 'b\r\nc')
    document.fields.title = '新: #文字'
    expect(serialize(document)).toBe(header.replace('old', '"新: #文字"') + 'b\r\nc')
  })

  it('does not synthesize metadata or H1 for ordinary text', () => {
    const note = loadDocument('')
    note.body = '\n第一段，**你好**。\n\nsecond'
    expect(derivedTitle(note.body)).toBe('第一段，你好。')
    expect(serialize(note)).toBe(note.body)
    note.fields.description = '换行\n文字'
    note.fields.tags = ['a, b', '2026', '带 空格']
    const saved = loadDocument(serialize(note))
    expect(saved.body).toBe(note.body)
    expect(saved.fields).toEqual(note.fields)
    expect(saved.original).not.toMatch(/title:|slug:|articleId:|status:/)
  })

  it('handles block values, null and final separators', () => {
    const note = loadDocument('---\ntitle:\ntags:\n  - hello\ndescription: |\n  hi\ncustom: 42\n---')
    note.fields = { title: '你好', description: 'line\ntwo', tags: ['local'] }
    note.body = '正文'
    const text = serialize(note)
    expect(text).toContain('custom: 42\n---\n正文')
    expect(loadDocument(text).fields).toEqual(note.fields)
  })

  it.each(['\n', '\r\n'])('keeps comments on empty values with %j line endings', eol => {
    const text = ['\uFEFF---', 'title: # 待填写', 'description:   # 文章摘要', 'tags:\t# 文章标签',
      'custom: 保留', '---', '正文', ''].join(eol)
    const draft = loadDocument(text)
    draft.fields.title = '新标题'
    const title = text.replace('# 待填写', '"新标题" # 待填写')
    expect(saveSnapshot(draft).original).toBe(title)
    draft.fields.description = '新摘要'
    const description = title.replace('# 文章摘要', '"新摘要" # 文章摘要')
    expect(saveSnapshot(draft).original).toBe(description)
    draft.fields.tags = ['春天', '秋天']
    const saved = saveSnapshot(draft)
    expect(saved.original).toBe(description.replace('# 文章标签', '["春天","秋天"] # 文章标签'))
    expect(saved.fields).toEqual(draft.fields)
    expect(saveSnapshot(saved).original).toBe(saved.original)
  })

  it.each(['  ', '    '])('appends at the root mapping indentation %j', indent => {
    const header = '\uFEFF---\r\n# 文件说明\r\n' + indent + 'title: 旧标题\r\n' +
      indent + 'custom: 保留\r\n# 末尾注释\r\n'
    const tail = '...\r\n正文\r\n'
    const draft = loadDocument(header + tail)
    draft.fields.description = '新摘要'
    draft.fields.tags = ['春天']
    const saved = saveSnapshot(draft)
    expect(saved.original).toBe(header + indent + 'description: "新摘要"\r\n' + indent + 'tags: ["春天"]\r\n' + tail)
    expect(saved.fields).toEqual(draft.fields)
  })

  it('preserves comments and blank lines inside empty block scalar ranges', () => {
    const text = '---\r\ntitle: | # 待填写\r\ndescription: >-  # 文章摘要\r\n\r\ncustom: 保留\r\n---\r\n正文'
    const draft = loadDocument(text)
    draft.fields.title = '新标题'
    draft.fields.description = '新摘要'
    expect(saveSnapshot(draft).original).toBe(text.replace('|', '"新标题"').replace('>-', '"新摘要"'))
  })

  it.each(['tags: [&tag 春天]', 'tags:\n  - &tag 春天'])('protects anchors inside %s', tags => {
    const header = '---\n' + tags + '\nextra: *tag\n---\n'
    const note = loadDocument(header + '原文')
    note.body = '修改正文'
    expect(serialize(note)).toBe(header + note.body)
    note.fields.tags = ['夏天']
    expect(() => serialize(note)).toThrow()
    expect(note.original).toBe(header + '原文')
  })

  it('requires raw repair for dangling aliases in unknown fields', () => {
    const note = loadDocument('---\ntitle: 例子\nextra: *missing\n---\n正文')
    expect(note.issue).toBeTruthy()
    expect(() => serialize(note)).toThrow()
    expect(serialize(loadDocument('---\nextra: &x [*x]\n---\n正文'))).toContain('extra: &x [*x]')
  })

  it('preserves explicit YAML types on tag entries', () => {
    const text = '---\ntags: [!!str 2026]\n---\n原文'
    const note = loadDocument(text)
    expect(note.fields.tags).toEqual(['2026'])
    expect(serialize(note)).toBe(text)
    note.fields.tags.push('春天')
    expect(() => serialize(note)).toThrow(/特殊 YAML 标记/)
  })

  it.each(['---\nfoo: [x\n---\nbody', '---\ntitle: X', '---\nfoo: 1\nfoo: 2\n---\n', '---\ntags: 12\n---\n'])('blocks ambiguous edits for %j', text => {
    const note = loadDocument(text)
    expect(note.issue).toBeTruthy()
    expect(note.original).toBe(text)
    expect(() => serialize(note)).toThrow()
  })
})

describe('thematic breaks and frontmatter', () => {
  it.each(['---\n', '---\n\n正文', '---\n# 标题\n\n正文\n---\n余文', '---\n普通段落\n---\n下一段',
    '---\n- 任务\n- 清单', '---\n[文档](https://example.org)', '---\n---\n正文', '---\n![封面](cover.png)',
  ])('keeps the rule in the body for %j', text => {
    const draft = loadDocument(text)
    expect(draft.issue).toBeUndefined()
    expect(draft.body).toBe(text)
    draft.body += '\n新增'
    expect(serialize(draft)).toBe(draft.body)
    expect(saveSnapshot(draft).body).toBe(draft.body)
  })

  it('round trips a rule with BOM, CRLF and newly added metadata', () => {
    const draft = loadDocument('\uFEFF---\r\n# 标题\r\n')
    expect(draft.body).toBe('---\n# 标题\n')
    draft.fields.title = '手动'
    const next = saveSnapshot(draft)
    expect(next.original).toBe('\uFEFF---\r\ntitle: "手动"\r\n---\r\n---\r\n# 标题\r\n')
    expect(next.body).toBe(draft.body)
  })

  it.each(['---\nmeta: {a: [1, 2]} # extra\n...\n','---\n{custom: 42}\n---\n',
    '---\n# 保留\n自定义字段: &x 42\nref: *x\n---\n'])('preserves unknown metadata %j', header => {
    const draft = loadDocument(header + '---\n正文')
    expect(draft.body).toBe('---\n正文')
    draft.body += '!'
    expect(saveSnapshot(draft).original).toBe(header + '---\n正文!')
  })

  it.each(['---\nunknown: 1\n', '---\ntags: [x\n---\n正文', '---\n{unknown: 2}\n正文',
    '---\n# 注释\ntitle: 原文\n正文', '---\ntitle 原文\n---\n正文',
  ])('requires an explicit choice for %j', text => {
    const draft = loadDocument(text)
    expect(draft.issue).toBeTruthy()
    expect(() => serialize(draft)).toThrow()
    const literal = loadDocument(text, 'markdown')
    expect(serialize(literal)).toBe(text)
    literal.body += '补充'
    const next = saveSnapshot(literal)
    expect(next.body).toBe(text + '补充')
    expect(next.original).toBe(text + '补充')
    expect(loadDocument(next.original).issue).toBeTruthy()
  })

  it.each(['---\ntitle: 待确认\n---\n正文', '---\ncustom: ['])('does not silently reclassify typed text %j', text => {
    const draft = loadDocument('')
    draft.body = text
    expect(() => saveSnapshot(draft)).toThrow(/原始文件/)
    expect(draft.body).toBe(text)
    expect(saveSnapshot(loadDocument(text, 'markdown')).body).toBe(text)
  })
})

describe('protected metadata recovery', () => {
  it('never duplicates a valueless explicit key and keeps other edits in the recovery preview', () => {
    const header = '---\n? title\ncustom: 保留\n---\n'
    const draft = loadDocument(header + '正文')
    draft.body += '！'
    draft.fields.title = '待处理'
    draft.fields.description = '可保留'
    expect(() => saveSnapshot(draft)).toThrow(/原始文件/)
    const preview = rawSnapshot(draft)
    expect(preview.recovery?.keys).toEqual(['title'])
    expect(preview.source).toBe(header.replace('保留\n', '保留\ndescription: "可保留"\n') + '正文！')
    expect(draft.fields.title).toBe('待处理')
    expect(draft.original).toBe(header + '正文')
    expect(saveSnapshot({ ...draft, fields: preview.recovery!.fields }).original).toBe(preview.source)
  })

  it('can always preview the original header with current body if the mapping prefix is unsafe', () => {
    const header = '\uFEFF---\r\n\uFEFF  custom:\r\n    nested: 保留\r\n...\r\n'
    const draft = loadDocument(header + '原文')
    expect(draft.body).toBe('原文')
    draft.body = '改过的正文\n下一段'
    draft.fields.tags = ['暂存']
    expect(() => serialize(draft)).toThrow(/原始文件/)
    const preview = rawSnapshot(draft)
    expect(preview.source).toBe(header + '改过的正文\r\n下一段')
    expect(preview.recovery?.keys).toEqual(['tags'])
    expect(draft.fields.tags).toEqual(['暂存'])
    expect(saveSnapshot({ ...draft, fields: preview.recovery!.fields }).original).toBe(preview.source)
  })

  it.each(['tags: [&tag 春天]\nextra: *tag', 'tags: [!!str 春天]'])('recovers only protected edits for %s', yaml => {
    const header = '---\n' + yaml + '\ntitle: 旧\n---\n'
    const draft = loadDocument(header + '正文')
    draft.body += '新段落'
    draft.fields.title = '新'
    draft.fields.tags.push('本地')
    expect(() => saveSnapshot(draft)).toThrow(ProtectedFieldsError)
    const restored = restoreProtected(draft)
    expect(restored?.keys).toEqual(['tags'])
    const next = saveSnapshot({ ...draft, fields: restored!.fields })
    expect(next.original).toBe(header.replace('旧', '"新"') + draft.body)
    expect(draft.fields.tags).toEqual(['春天', '本地'])
    expect(restoreProtected(next)).toBeUndefined()
  })

  it('can recover several fields and retain an editable summary', () => {
    const draft = loadDocument('---\ntitle: &t 标题\ncopy: *t\ntags: [!!str 01]\n---\n正文')
    draft.fields = { title: '临时', description: '保留', tags: [] }
    const recovery = restoreProtected(draft)!
    expect(recovery.keys).toEqual(['title','tags'])
    expect(recovery.fields).toEqual({ title: '标题', description: '保留', tags: ['01'] })
  })

  it('also recovers unsupported insertions in a flow mapping', () => {
    const draft = loadDocument('---\n{extra: 1}\n---\n正文')
    draft.fields.description = '临时摘要'
    expect(restoreProtected(draft)?.keys).toEqual(['description'])
    expect(() => saveSnapshot(draft)).toThrow(ProtectedFieldsError)
  })
})

describe('automatic title', () => {
  it('does not scan an arbitrarily long introduction', () => {
    expect(derivedTitle('<!--' + 'x'.repeat(100_000) + '-->\n# 超出范围')).toBe('未命名文档')
  })

  it.each([
    ['## **标题** 与 [链接](https://example.com) ###', '标题 与 链接'],
    ['\n---\n***\n___\n\n> **第一段**，含 ~~删除~~ 与 `a_b`。\n\n第二段', '第一段，含 删除 与 a_b。'],
    ['标题一\n=======\n\n正文', '标题一'],
    ['![仅替代文字](cover.png "图片说明")\n\n正文', '正文'],
    ['[![缩略图](a.png)](b)\n*图注：不要用作标题*\n\n正文', '正文'],
    ['![图](a.png) 真的标题', '真的标题'],
    ['![图](a.png)', '未命名文档'],
    ['~~~ts\n# 假标题\n~~~\n\n# 真标题', '真标题'],
    ['````\n```\n注释\n````\n\n正文', '正文'],
    ['    code\n\n<!--\n# 注释\n-->\n\n- 有效正文', '有效正文'],
    ['<!--\n仍在注释内', '未命名文档'],
    ['引用 <!--内部内容--> A &amp; B', '引用 A & B'],
    ['\n\n1. **正文** [链接](u)', '正文 链接'],
  ])('extracts %j', (body, expected) => expect(derivedTitle(body)).toBe(expected))
})
