// Loaded only by the local "pnpm probe" Vite server, in its own dev window.
// Uses the in-memory guide. Never opens a file or asks for a filesystem grant.
import { EditorView } from '@codemirror/view'
import { undo, redo } from '@codemirror/commands'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { native } from '../src/lib/native'
import { renderPreview } from '../src/lib/preview'
import { tick } from 'svelte'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const paint = () => Promise.race([wait(50), new Promise<void>(resolve => requestAnimationFrame(() => resolve()))])
function check(ok: unknown, name: string): asserts ok {
  if (!ok) throw new Error(name)
}
const button = (name: string) => document.querySelector<HTMLButtonElement>('button[aria-label="' + name + '"]')!
const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()

async function checkPanels() {
  const folders = button('文件夹栏')
  const documents = button('文档列表')
  const settings = document.querySelector<HTMLButtonElement>('.folders footer button')!
  const dialog = document.querySelector('dialog')!
  const app = document.querySelector('.app')!
  const initial = [folders, documents].map(b => b.ariaExpanded)
  try {
    for (const toggle of [folders, documents]) if (toggle.ariaExpanded === 'false') toggle.click()
    await wait(300)
    const center = (selector: string) => bounds(selector).top + bounds(selector).height / 2
    const checkTitlebar = async () => {
      const [x, y, left] = await invoke<[number, number, number]>('titlebar_metrics')
      check(left === 16, 'window inset not restored ' + left)
      check(bounds('.folder-toggle').left > x + 7, 'window controls overlap at ' + x)
      for (const selector of ['.folder-toggle svg', '.toolbar .title', '.list-toggle svg', '.toolbar [aria-label="源码"]',
        ...(!document.querySelector('#documents')?.hasAttribute('inert') ?
          ['.documents header strong', '.documents header .icon svg'] : [])]) {
        check(Math.abs(center(selector) - y) < 1, selector + ' center ' + center(selector) + ', native center ' + y)
      }
    }
    await checkTitlebar()
    for (let reset = 0; reset < 3; reset++) {
      await invoke('titlebar_metrics', { simulateReset: true })
      await wait(180)
      await checkTitlebar()
    }
    check(Math.abs(center('.folders footer button') - center('.documents footer span')) < 1, 'footer alignment')
    check(bounds('.list-toggle').right <= bounds('.toolbar [aria-label="源码"]').left, 'list toggle placement')
    check(['源码','分栏','预览','大纲','更多'].every(name => button(name).parentElement === documents.parentElement),
      'toolbar actions must be peers')
    check(button('保存').closest('#more'), 'save belongs to the more menu')
    const filled = (toggle: HTMLButtonElement) => getComputedStyle(toggle.querySelector('svg path')!).fillOpacity === '1'
    check(filled(folders) && filled(documents), 'expanded sidebars should be filled')
    check(button('分栏').querySelectorAll('svg rect').length === 2 && button('预览').querySelector('svg circle'),
      'split panes and eye icons')
    const left = bounds('.folder-toggle').left
    settings.click()
    await wait(300)
    check(dialog.open && getComputedStyle(app).filter.includes('blur('), 'settings backdrop')
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    await wait(250)
    check(!dialog.open && getComputedStyle(app).filter === 'none', 'settings dismissal')
    settings.click()
    await tick()
    check(dialog.open, 'reopen settings')
    // A paused animation never resolves its finished promise.
    const blocked = new Animation()
    dialog.getAnimations = () => [blocked]
    try {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      await wait(500)
      check(!dialog.open, 'stalled animation blocked settings dismissal')
    } finally {
      Reflect.deleteProperty(dialog, 'getAnimations')
    }
    folders.click()
    documents.click()
    await wait(300)
    check(!bounds('#folders').width && !bounds('#documents').width && bounds('.folder-toggle').left === left,
      'collapsed panes')
    check(!filled(folders) && !filled(documents), 'collapsed sidebars should be outlines')
    await checkTitlebar()
    documents.click()
    await wait(300)
    check(!bounds('#folders').width && bounds('#documents').width && bounds('.folder-toggle').right <=
      bounds('.documents header strong').left, 'independent list restore')
    check(!filled(folders) && filled(documents), 'independent sidebar indicators')
    await checkTitlebar()
    button('切换专注模式').click()
    await tick()
    folders.click()
    await wait(300)
    check(bounds('#folders').width && !bounds('#documents').width, 'independent folder restore from focus')
    await checkTitlebar()
  } finally {
    for (const [i, toggle] of [folders, documents].entries()) if (toggle.ariaExpanded !== initial[i]) toggle.click()
    await wait(300)
  }
}

async function checkProperties() {
  button('文档属性').click()
  await wait(300)
  const summary = document.querySelector<HTMLTextAreaElement>('#summary')!
  const input = document.querySelector<HTMLInputElement>('#tag-input')!
  const height = summary.offsetHeight
  summary.value = '第一行\n第二行'
  summary.dispatchEvent(new Event('input', { bubbles: true }))
  input.value = '写作，随笔,写作'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }))
  await tick()
  check(summary.offsetHeight > height && !document.querySelector('.tag'), 'summary growth or IME guard')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await tick()
  check(document.querySelectorAll('.tag').length === 2, 'tag entry and deduplication')
  button('移除标签 写作').click()
  await tick()
  check(document.querySelectorAll('.tag').length === 1 && button('移除标签 随笔'), 'tag removal')
  button('文档属性').click()
  await wait(300)
  check(!bounds('#properties').height, 'properties collapse')
}

// Exercise the UI recovery paths without opening a picker or writing a user file.
async function checkRawRecovery() {
  const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-content')!)!
  const raw = () => document.querySelector<HTMLTextAreaElement>('dialog textarea')!
  const open = () => Array.from(document.querySelectorAll<HTMLButtonElement>('#more button'))
    .find(b => b.textContent?.includes('原始文件'))!.click()
  const field = (target: HTMLTextAreaElement | HTMLInputElement, value: string) => {
    target.value = value
    target.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const apply = async (selector = 'button.primary') => {
    document.querySelector<HTMLButtonElement>('dialog .dialog-actions ' + selector)!.click()
    await wait(300)
  }
  const saved: string[] = []
  const save = native.saveNew
  native.saveNew = async (_, _name, content) => { saved.push(content); return null }
  try {
    const sample = '---\ntags: [&tag 春天]\nextra: *tag\n---\n正文'
    open()
    await tick()
    field(raw(), sample)
    await apply()
    const cm = view()
    check(cm.state.doc.toString() === '正文', 'raw header separation')
    cm.dispatch({ changes: { from: 2, insert: '!' } })
    button('文档属性').click()
    await wait(300)
    const tags = document.querySelector<HTMLInputElement>('#tag-input')!
    const title = document.querySelector<HTMLInputElement>('input[aria-label="文档标题"]')!
    const summary = document.querySelector<HTMLTextAreaElement>('#summary')!
    // Event guard only. This cannot establish real OS input method behavior.
    for (const input of [title, summary, tags]) {
      input.focus()
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      button('分栏').click()
      await tick()
      check(button('源码').ariaPressed === 'true', 'composition guard ' + input.id)
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    }
    field(title, '手动')
    field(tags, 'test')
    tags.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()
    check(document.title.includes('手动'), 'manual title priority')
    button('保存').click()
    await wait(100)
    check(!saved.length && document.querySelector('.notice')?.textContent?.includes('tags'), 'unsafe save')
    open()
    await tick()
    check(raw().value.includes('正文!') && raw().value.includes('&tag 春天'), 'safe recovery snapshot')
    await apply('button:first-child')
    check(button('移除标签 test') && cm.state.doc.toString() === '正文!', 'cancel discards recovery only')
    document.querySelector<HTMLButtonElement>('.notice button')!.click()
    await tick()
    await apply()
    const restoredTitle = title.value
    check(view() === cm && !button('移除标签 test') && restoredTitle === '手动', 'selective restore')
    check(undo(cm) && cm.state.doc.toString() === '正文' && redo(cm), 'recovery history')
    button('保存').click()
    await wait(100)
    check(saved[0] === sample.replace('\nextra: *tag\n','\nextra: *tag\ntitle: "手动"\n') + '!', 'recovered write')
    open()
    await tick()
    const ambiguous = '---\ntitle: incomplete'
    field(raw(), ambiguous)
    await apply()
    check(raw()?.value === ambiguous, 'incomplete YAML guard')
    await apply('button:nth-child(2)')
    check(view().state.doc.toString() === ambiguous, 'explicit literal mode')
    check(document.activeElement === view().contentDOM, 'focus after literal choice')
    button('保存').click()
    await wait(100)
    check(saved[1] === ambiguous, 'literal roundtrip')

    const setRaw = async (source: string) => {
      open()
      await tick()
      field(raw(), source)
      await apply()
    }
    await setRaw('---\ntitle: # 待填写\ndescription: # 文章摘要\ntags: # 文章标签\ncustom: 保留\n---\n正文')
    field(title, '新标题')
    field(summary, '新摘要')
    field(tags, '春天')
    button('保存').click()
    await wait(100)
    check(saved[2] === '---\ntitle: "新标题" # 待填写\ndescription: "新摘要" # 文章摘要\ntags: ["春天"] # 文章标签\ncustom: 保留\n---\n正文',
      'empty values with inline comments')
    await setRaw('---\n  title: 旧标题\n  custom: 保留\n---\n正文')
    field(summary, '追加')
    field(tags, '春天')
    button('保存').click()
    await wait(100)
    check(saved[3] === '---\n  title: 旧标题\n  custom: 保留\n  description: "追加"\n  tags: ["春天"]\n---\n正文',
      'indented mapping insertions')

    // A BOM inside the header makes the map prefix unsafe to reuse as indentation.
    const unsafe = '---\n\uFEFF  custom:\n    nested: 保留\n---\n正文'
    await setRaw(unsafe)
    const edited = view()
    edited.dispatch({ changes: { from: 2, insert: '新段落' } })
    field(title, '暂存标题')
    field(summary, '暂存摘要')
    field(tags, '暂存标签')
    const copyAs = Array.from(document.querySelectorAll<HTMLButtonElement>('#more button'))
      .find(b => b.textContent?.includes('另存为'))!
    for (const saveButton of [button('保存'), copyAs]) {
      saveButton.click()
      await wait(100)
      check(saved.length === 4 && document.querySelector('.notice')?.textContent?.includes('缩进'),
        'failed serialization must not write')
    }
    document.querySelector<HTMLButtonElement>('.notice button')!.click()
    await tick()
    const warning = document.querySelector('dialog p')?.textContent
    check(raw()?.value === unsafe + '新段落' && ['暂存标题', '暂存摘要', '暂存标签'].every(v => warning?.includes(v)),
      'fallback includes current body and identifies pending values')
    await apply('button:first-child')
    check(title.value === '暂存标题' && summary.value === '暂存摘要' && button('移除标签 暂存标签') &&
      edited.state.doc.toString() === '正文新段落', 'cancel preserves all edits')
    open()
    await tick()
    await apply()
    check(saved.length === 4 && view() === edited && !title.value && !summary.value && !button('移除标签 暂存标签'),
      'explicit recovery must not save or remount')
    check(undo(edited) && edited.state.doc.toString() === '正文' && redo(edited), 'fallback undo history')
    button('保存').click()
    await wait(100)
    check(saved[4] === unsafe + '新段落', 'explicit save after fallback')
  } finally {
    native.saveNew = save
  }
}

const example = '// 记录\nconst rain: number = 3\nconsole.log("雨", rain)\n'

async function checkCodePreview() {
  const blocks = document.querySelectorAll('article pre code')
  const code = blocks[1]
  // First use loads a language chunk from the local app bundle.
  for (let i = 0; !code?.querySelector('.code-keyword') && i < 100; i++) await wait(30)
  check(code?.textContent === example && !blocks[0].children.length, 'code text and plain Mermaid')
  const colors = ['keyword', 'comment', 'string', 'value', 'type', 'function'].map(key => {
    const token = code.querySelector('.code-' + key)
    check(token, 'missing code ' + key)
    return getComputedStyle(token).color
  })
  check(new Set(colors).size === colors.length, 'code colors ' + colors)
}

function checkMarkdown() {
  const css = (selector: string) => getComputedStyle(document.querySelector(selector)!)
  const tokens = ['.md-emphasis:not(.md-strong)', '.md-strong:not(.md-emphasis)', '.md-emphasis.md-strong', '.md-strike']
  const colors = tokens.map(token => css('.cm-content ' + token + ':not(.md-mark)').color)
  check(new Set(colors).size === tokens.length, 'Markdown source colors ' + colors)
  const strong = css('article blockquote strong')
  check(strong.fontSize === css('article').fontSize && strong.fontWeight === '700' &&
    strong.whiteSpace === 'normal' && strong.fontSynthesis.includes('weight'), 'strong should keep the reading size and wrap')
  check(css('article h1 strong').fontSize === css('article h1').fontSize, 'strong inside a heading')
  const em = css('article em')
  check(em.fontStyle === 'italic' && em.fontSynthesis.includes('style') &&
    css('article em strong').fontStyle === 'italic', 'italic and combined emphasis')
  check(css('article blockquote').color !== css('article').color &&
    css('article blockquote').borderLeftColor !== css('article').color, 'muted quote')
  check(css('article td:first-child').textAlign === 'center' && css('article th:last-child').textAlign === 'right' &&
    !document.querySelector('article table [style]'), 'table alignment')
}

async function probe() {
  await wait(350)
  check(document.visibilityState === 'visible', 'Window is hidden, bring it forward and retry')
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-content')!)
  check(view, 'CodeMirror was not mounted')
  const original = view.state.doc.toString()
  check(original.startsWith('# 在本地，'), 'Expected untouched guide')
  await checkPanels()
  const font = await document.fonts.load('400 18px "LXGW WenKai"', '中文写作')
  check(font.length && font.every(f => f.status === 'loaded'), 'WenKai not loaded')
  const source = [
    '# 标题 **章节**',
    '> 引用 *强调* **重要** ***复合*** ~~删除~~ [链接](https://example.invalid)',
    '| 日期 | 数量 |\n| :---: | ---: |\n| 周一 | 3 |',
    '```mermaid\na-->b\n```',
    '```TS title="example.ts"\n' + example + '```',
  ].join('\n\n')
  const set = (text: string) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
  set(source)
  await paint()
  const metrics = new Set([...view.contentDOM.querySelectorAll('span')].map(span => {
    const css = getComputedStyle(span)
    return [css.fontSize, css.fontWeight, css.fontStyle, css.lineHeight].join(' ')
  }))
  check(metrics.size === 1, 'inconsistent source typography ' + [...metrics])
  const start = source.indexOf('引用')
  view.dispatch({ selection: { anchor: start, head: start + 2 } })
  const theme = document.documentElement.dataset.theme
  const app = document.querySelector<HTMLElement>('.app')!
  const face = app.style.getPropertyValue('--face')
  button('分栏').click()
  await wait(300)
  checkMarkdown()
  await checkCodePreview()
  document.documentElement.dataset.theme = theme === 'light' ? 'dark' : 'light'
  app.style.setProperty('--face', 'system-ui')
  await wait(180)
  check(getComputedStyle(view.scrollDOM).fontFamily.includes('system-ui'), 'system font')
  checkMarkdown()
  await checkCodePreview()
  document.documentElement.dataset.theme = theme
  app.style.setProperty('--face', face)
  button('预览').click()
  await wait(160)
  await checkCodePreview()
  button('源码').click()
  await tick()
  check(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) === '引用', 'selection lost')
  view.dispatch(view.state.replaceSelection('中文选区'))
  check(undo(view) && view.state.doc.toString() === source && redo(view), 'undo/redo')
  const target = document.createElement('article')
  renderPreview(target, [
    '<script>window.__TAURI_INTERNALS__.invoke("finish")</script>',
    '<iframe src="file:///tmp/example"></iframe>',
    '![img](https://example.invalid/a.png) [remote](https://example.invalid) [bad](javascript:alert(1))',
    '<img src=x onerror=alert(1)>', '## 标题'
  ].join('\n\n'))
  check(!target.querySelector('a,script,style,img,iframe,object,form,svg,[src],[href],[onerror]') &&
    target.querySelector('h2')?.dataset.line === '9', 'preview boundary or source map')

  const snippet = '<img src="file:///test" onerror="alert(1)"> &amp;\n'
  renderPreview(target, [
    '~~~html\n' + snippet + '~~~', '```unknown\n' + snippet + '```',
    '```\n' + snippet + '```', '```ts\n' + example.repeat(1000) + '```',
  ].join('\n\n'))
  const fences = target.querySelectorAll('pre code')
  for (let i = 0; !fences[0]?.children.length && i < 100; i++) await wait(30)
  check(fences[0].querySelector('.code-property') && fences[0].textContent === snippet &&
    !target.querySelector('img,script,style,[src],[style],[onerror]'), 'HTML code escaped')
  check(fences.length === 4 && [...fences].slice(1).every(node => !node.children.length) &&
    fences[3].textContent === example.repeat(1000), 'unknown, unlabeled and oversized code preserved')
  renderPreview(target, '```ts\n' + example + '```')
  const stale = target.querySelector('pre code')!
  renderPreview(target, '已经切换')
  await tick()
  check(!stale.children.length && target.textContent === '已经切换', 'stale highlighter discarded')

  const long = '## 散步笔记\n\n路边的树，**新叶** 和 [河流](https://example.invalid)。\n\n'.repeat(1800)
  set(long)
  await wait(350)
  const times: number[] = []
  for (let i = 0; i < 30; i++) {
    const before = performance.now()
    view.dispatch({ changes: { from: 0, insert: '字' } })
    await tick()
    times.push(performance.now() - before)
    await paint()
  }
  times.sort((a,b) => a - b)
  const article = document.querySelector('article')!
  button('分栏').click()
  await tick()
  const then = performance.now()
  renderPreview(article, long)
  const height = article.scrollHeight
  const render = performance.now() - then
  await wait(600)
  view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight * .45
  await wait(300)
  check(article.scrollTop > 0, 'scroll sync')
  const scrollFraction = article.scrollTop / article.scrollHeight
  check(Math.abs(.45 - scrollFraction) < .04, 'source position drift')
  button('源码').click()
  set(original)
  await tick()
  check(!article.firstChild, 'hidden preview retained DOM')
  button('大纲').click()
  await wait(300)
  const rows = document.querySelectorAll<HTMLButtonElement>('.outline [data-line]')
  check(rows.length >= 2, 'outline did not refresh')
  const first = rows[0].getBoundingClientRect()
  const second = rows[1].getBoundingClientRect()
  check(first.width > 0 && first.left === second.left && first.bottom === second.top, 'outline row layout')
  rows[1].click()
  check(view.state.doc.lineAt(view.state.selection.main.head).number === Number(rows[1].dataset.line), 'outline navigation')
  button('大纲').click()
  await tick()
  document.querySelector<HTMLButtonElement>('#more button')!.click()
  await wait(100)
  const fresh = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-content')!)
  check(fresh && fresh !== view && fresh.state.doc.length === 0, 'new document creation')
  check(document.activeElement === fresh.contentDOM, 'new document focus ' + document.activeElement?.className)
  const windowFocused = document.hasFocus()
  await checkProperties()
  fresh.dispatch({ changes: { from: 0, insert: '仅在内存中' } })
  await tick()
  document.querySelector<HTMLButtonElement>('#more button')!.click()
  await tick()
  check(document.querySelector('dialog')?.open, 'unsaved guard')
  document.querySelector<HTMLButtonElement>('dialog .dialog-actions button')!.click()
  await wait(250)
  check(!document.querySelector('dialog')?.open && fresh.state.doc.toString() === '仅在内存中', 'cancel transition')
  await checkRawRecovery()
  return {
    pass: true, visibility: document.visibilityState, windowFocused, fontFaces: font.length, typography: [...metrics],
    units: long.length, lines: long.split('\n').length, edits: times.length,
    editTickMedianMs: times[14], editTickP95Ms: times[28], previewDomMs: render, height, scrollFraction,
  }
}

if (isTauri() && import.meta.env.DEV && import.meta.env.VITE_M7_PROBE === '1') {
  probe().catch(error => ({ pass: false, error: String(error), trace: error.stack }))
    .then(async result => {
      import.meta.hot?.send('m7:result', result)
      await wait(500)
      await native.finish()
    })
}
