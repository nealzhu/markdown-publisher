import { describe, expect, it } from 'vitest'
import { derivedTitle, loadDocument, serialize } from '../src/lib/document'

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

  it.each(['---\nfoo: [x\n---\nbody', '---\ntitle: X', '---\nfoo: 1\nfoo: 2\n---\n', '---\ntags: 12\n---\n'])('blocks ambiguous edits for %j', text => {
    const note = loadDocument(text)
    expect(note.issue).toBeTruthy()
    expect(note.original).toBe(text)
    expect(() => serialize(note)).toThrow()
  })
})
