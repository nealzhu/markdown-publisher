<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { EditorState, EditorSelection, Compartment } from '@codemirror/state'
  import { EditorView, keymap, placeholder } from '@codemirror/view'
  import { history, defaultKeymap, historyKeymap, indentWithTab, undo, undoDepth, redo, redoDepth, selectAll } from '@codemirror/commands'
  import { openSearchPanel, searchKeymap } from '@codemirror/search'
  import { command, edit, sections } from '../lib/context-menu'
  import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
  import { syntax } from '../lib/syntax'
  import { addons } from '../lib/extensions'
  import { clearPreview, followSource, renderPreview } from '../lib/preview'

  let { body, mode, readonly, onChange, onCursor }: {
    body: string; mode: 'source' | 'split' | 'preview'; readonly: boolean
    onChange: (body: string) => void; onCursor: (line: number, column: number) => void
  } = $props()

  let container: HTMLDivElement
  let preview: HTMLElement
  let view: EditorView | undefined
  const access = new Compartment()
  const render = addons.find(addon => addon.preview)?.preview ?? renderPreview
  let frame = 0
  let previousMode: typeof mode = 'source'

  function sync() {
    if (!view || mode !== 'split') return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!view || mode !== 'split') return
      const { scrollTop, scrollHeight, clientHeight } = view.scrollDOM
      const block = view.lineBlockAtHeight(scrollTop)
      const line = view.state.doc.lineAt(block.from).number
      followSource(preview, line, scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 2)
    })
  }

  export function focus() { view?.focus() }
  export function composing() { return !!view?.compositionStarted }
  export function sourceMenu(event: MouseEvent) {
    const cm = view
    if (!cm || cm.compositionStarted) return []
    cm.focus()
    const pos = cm.posAtCoords({ x: event.clientX, y: event.clientY })
    if (pos != null && !cm.state.selection.ranges.some(r => r.from <= pos && pos <= r.to)) {
      cm.dispatch({ selection: { anchor: pos } })
    }
    const writable = !readonly
    const selected = cm.state.selection.ranges.some(r => !r.empty)
    const wrap = (mark: string) => {
      if (cm.state.readOnly || cm.compositionStarted) return
      const changes = cm.state.changeByRange(({ from, to }) => ({
        changes: { from, to, insert: mark + cm.state.sliceDoc(from, to) + mark },
        range: EditorSelection.range(from + mark.length, to + mark.length),
      }))
      cm.dispatch({ ...changes, userEvent: 'input.format', scrollIntoView: true })
      cm.focus()
    }
    return sections(
      [writable && command('撤销', () => undo(cm), undoDepth(cm.state) > 0, 'Cmd+Z'),
        writable && command('重做', () => redo(cm), redoDepth(cm.state) > 0, 'Cmd+Shift+Z')],
      [writable && selected && edit('Cut'), selected && edit('Copy'), writable && edit('Paste'),
        command('全选', () => selectAll(cm), !!cm.state.doc.length, 'Cmd+A')],
      [writable && command('加粗', () => wrap('**')), writable && command('斜体', () => wrap('*')),
        writable && command('行内代码', () => wrap('`'))],
      [command('查找…', () => openSearchPanel(cm), true, 'Cmd+F')],
    )
  }
  export function previewMenu() {
    const selection = window.getSelection()
    const selected = selection && !selection.isCollapsed && preview.contains(selection.anchorNode)
    return sections([selected && edit('Copy'), command('全选预览内容', () => selection?.selectAllChildren(preview))])
  }
  export function jump(line: number) {
    if (!view) return
    const at = view.state.doc.line(Math.min(line, view.state.doc.lines)).from
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start' }) })
    if (mode === 'preview') followSource(preview, line, false)
    else view.focus()
  }

  onMount(() => {
    view = new EditorView({
      parent: container,
      doc: body,
      extensions: [
        markdown({ base: markdownLanguage, completeHTMLTags: false }),
        history(), keymap.of([...historyKeymap, ...defaultKeymap, ...searchKeymap, indentWithTab]),
        EditorView.lineWrapping, syntax, placeholder('从这里开始写作…'),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 正文', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
        access.of(EditorState.readOnly.of(readonly)),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            const pos = update.state.selection.main.head
            const line = update.state.doc.lineAt(pos)
            onCursor(line.number, pos - line.from + 1)
          }
        }),
        ...addons.flatMap(addon => addon.editor ?? []),
      ],
    })
    view.scrollDOM.addEventListener('scroll', sync)
    document.addEventListener('visibilitychange', sync)
    if (mode !== 'preview') view.focus()
    return () => {
      cancelAnimationFrame(frame)
      view?.scrollDOM.removeEventListener('scroll', sync)
      document.removeEventListener('visibilitychange', sync)
      view?.destroy()
      view = undefined
    }
  })

  $effect(() => {
    const locked = readonly
    view?.dispatch({ effects: access.reconfigure(EditorState.readOnly.of(locked)) })
  })
  $effect(() => {
    const typing = previousMode === 'split' && mode === 'split'
    previousMode = mode
    if (mode === 'source') { clearPreview(preview); return }
    const value = body
    const handle = setTimeout(() => {
      try { render(preview, value); sync() }
      catch { clearPreview(preview); preview.textContent = '预览失败，请切回源码检查。' }
    }, typing ? 140 : 0)
    return () => clearTimeout(handle)
  })
  $effect(() => {
    const visible = mode !== 'preview'
    if (visible) void tick().then(() => { view?.requestMeasure() })
  })
</script>

<div class="writing" class:split={mode === 'split'}>
  <div class="source" hidden={mode === 'preview'} bind:this={container}></div>
  <article aria-label="阅读预览" hidden={mode === 'source'} bind:this={preview}></article>
</div>
