<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { ChevronDown, Ellipsis, Save, Maximize2, Minimize2, ListTree, X, Check, CircleAlert, FileCode2, FolderOpen, FileText, SquarePen, Settings2, CopyPlus, RefreshCw } from '@lucide/svelte'
  import Editor from './components/Editor.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import Properties from './components/Properties.svelte'
  import Settings from './components/Settings.svelte'
  import { derivedTitle, loadDocument, normalize, restoreProtected, saveSnapshot, serialize, titleLimit } from './lib/document'
  import { native, basename, type OpenFile, type Scope, type Entry } from './lib/native'
  import { loadPreferences, storePreferences } from './lib/preferences'
  import { modes, type Mode } from './lib/actions'
  import { command, dispatchContext, fieldMenu, popup, sections } from './lib/context-menu'
  import { addons } from './lib/extensions'
  import guideText from './guide.md?raw'

  let prefs = $state(loadPreferences())
  const media = matchMedia('(prefers-color-scheme: dark)')
  let dark = $state(media.matches)
  let screenWidth = $state(window.innerWidth)
  let workspace = $state<Scope | null>(null)
  let entries = $state<Entry[]>([])
  let path = $state('')
  let file = $state<OpenFile | null>(null)
  let guide = $state(true)
  const start = loadDocument(guideText)
  let draft = $state(start)
  let savedBody = $state(start.body)
  let savedFields = $state(JSON.stringify(start.fields))
  let rawChanged = $state(false)
  let generation = $state(0)
  let mode = $state<Mode>('source')
  let metadata = $state(false)
  let focusMode = $state(false)
  let outline = $state(false)
  let busy = $state(false)
  let error = $state('')
  let showRawHelp = $state(false)
  let composingField: EventTarget | null = null
  let row = $state(1)
  let column = $state(1)
  let editor = $state<Editor>()
  let properties = $state<Properties>()
  let menu: HTMLDivElement
  let dialog: HTMLDialogElement
  let closing = $state(false)
  let modal = $state<'settings' | 'raw' | 'confirm' | ''>('')
  let raw = $state('')
  let rawSource = ''
  let recovery = $state<ReturnType<typeof restoreProtected>>()
  let rawError = $state('')
  const canUseLiteral = $derived(!recovery && /^\uFEFF?---[ \t]*\n/.test(raw))
  let pending = $state<(() => Promise<void>) | null>(null)

  const dirty = $derived(rawChanged || draft.body !== savedBody || JSON.stringify(draft.fields) !== savedFields)
  const prefix = $derived(draft.body.slice(0, titleLimit))
  const inferred = $derived(draft.fields.title.trim() ? '' : derivedTitle(prefix))
  const title = $derived(draft.fields.title.trim() || addons.find(a => a.profile?.displayTitle)?.profile?.displayTitle?.(draft) || inferred)
  const folders = $derived(!focusMode && prefs.folders)
  const documents = $derived(!focusMode && prefs.documents)
  const width = $derived(prefs.folderWidth * Number(folders) + prefs.documentWidth * Number(documents))
  const compact = $derived(screenWidth < width + (mode === 'split' ? 580 : 390))
  function togglePane(pane: 'folders' | 'documents') {
    if (focusMode) {
      focusMode = false
      prefs.folders = prefs.documents = false
    }
    prefs[pane] = !prefs[pane]
  }

  let outlineText = $state('')
  $effect(() => {
    if (!outline || focusMode) { outlineText = ''; return }
    const source = draft.body
    const handle = setTimeout(() => { outlineText = source }, 140)
    return () => clearTimeout(handle)
  })
  const headings = $derived.by(() => {
    if (!outlineText) return []
    let fence = ''
    return outlineText.split('\n').flatMap((line, i) => {
      const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
      if (delimiter && !fence) fence = delimiter
      else if (delimiter?.startsWith(fence)) fence = ''
      const match = !fence && line.match(/^ {0,3}(#{1,6})\s+(.+)/)
      return match ? [{ level: match[1].length, text: match[2], line: i + 1 }] : []
    })
  })

  $effect(() => {
    document.documentElement.dataset.theme = prefs.theme === 'system' ? dark ? 'dark' : 'light' : prefs.theme
    storePreferences(prefs)
  })
  onMount(() => {
    const followSystem = () => { dark = media.matches }
    media.addEventListener('change', followSystem)
    const listener = native.listen(id => id.startsWith('ctx-') ? dispatchContext(id) : action(id))
    return () => {
      media.removeEventListener('change', followSystem)
      void listener.then(stop => stop())
    }
  })

  function replace(content: string, next: OpenFile | null, isGuide = false) {
    if (file && file.id !== workspace?.id && file.id !== next?.id) void native.release(file.id)
    file = next
    guide = isGuide
    draft = loadDocument(content)
    savedBody = draft.body
    savedFields = JSON.stringify(draft.fields)
    rawChanged = false
    metadata = false
    mode = 'source'
    row = column = 1
    generation++
  }

  async function listing(id: string, directory: string) {
    return (await native.list(id, directory)).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  }
  async function navigate(directory: string) {
    if (!workspace) return
    entries = await listing(workspace.id, directory)
    path = directory
    prefs.documents = true
    focusMode = false
  }
  async function open(id: string, name: string) {
    const data = await native.read(id, name)
    replace(data.content, { id, path: name, version: data.version })
  }
  async function choose(folder: boolean) {
    const scope = await native.choose(folder, workspace?.id ?? null)
    if (!scope) return
    try {
      if (scope.file) await open(scope.id, scope.file)
      else {
        const items = await listing(scope.id, '')
        replace('', null)
        if (workspace) void native.release(workspace.id)
        workspace = scope
        entries = items
        path = ''
        prefs.folders = prefs.documents = true
        focusMode = false
      }
    } catch (e) {
      if (scope.id !== workspace?.id) void native.release(scope.id)
      throw e
    }
  }

  async function save(copy = false) {
    if (draft.issue) throw new Error('请先检查并修复原始文件。')
    let next
    try { next = saveSnapshot(draft) }
    catch (e) { showRawHelp = true; throw e }
    const content = next.original
    if (!file || copy) {
      const name = file ? basename(file.path).replace(/\.[^.]+$/, '') + ' 副本' : title.slice(0, 54)
      const result = await native.saveNew(workspace ? [workspace.id, path] : null, name, content)
      if (!result) return false
      const [scope, version] = result
      if (file && file.id !== workspace?.id) void native.release(file.id)
      file = { id: scope.id, path: scope.file!, version }
      if (workspace) {
        try { await navigate(path) } catch { error = '文件已保存，文档列表刷新失败。' }
      }
    } else if (dirty) {
      file.version = await native.save(file, content)
    }
    draft = next
    guide = rawChanged = false
    savedBody = draft.body
    savedFields = JSON.stringify(draft.fields)
    return true
  }

  function show(which: typeof modal) { modal = which; dialog.showModal() }
  async function dismiss() {
    if (closing || !dialog.open) return
    // Keep the native dialog and its backdrop in the top layer until the exit finishes.
    closing = true
    await tick()
    // WebKit can suspend animation frames while the window is occluded.
    // A stalled exit animation must not block cancel, save or quit indefinitely.
    const animations = dialog.getAnimations()
    if (animations.length) {
      let timer: number | undefined
      await Promise.race([
        Promise.allSettled(animations.map(animation => animation.finished)),
        new Promise<void>(resolve => { timer = window.setTimeout(resolve, 350) }),
      ])
      window.clearTimeout(timer)
    }
    dialog.close()
    modal = ''
    pending = null
    rawError = ''
    recovery = undefined
    rawSource = raw = ''
    closing = false
  }
  function openRaw() {
    recovery = draft.issue ? undefined : restoreProtected(draft)
    rawSource = draft.issue ? draft.original : serialize(recovery ? { ...draft, fields: recovery.fields } : draft)
    raw = normalize(rawSource)
    rawError = draft.issue ?? ''
    show('raw')
  }
  async function applyRaw(literal = false) {
    if (closing) return
    const eol = draft.original.match(/\r\n?|\n/)?.[0] ?? '\n'
    const edited = raw !== normalize(rawSource)
    const next = loadDocument(edited ? raw.replaceAll('\n', eol) : rawSource, literal ? 'markdown' : 'auto')
    if (next.issue) { rawError = next.issue; return }
    if (recovery && !edited) {
      // Keep the current CodeMirror instance, selection and undo history.
      draft.fields = recovery.fields
    } else if (edited || draft.issue || next.body !== draft.body || next.literal !== draft.literal) {
      const unchanged = !dirty && next.original === draft.original
      draft = next
      if (unchanged) {
        savedBody = next.body
        savedFields = JSON.stringify(next.fields)
      }
      rawChanged = !unchanged
      generation++
      row = column = 1
    }
    error = ''
    showRawHelp = false
    if (literal && mode === 'preview') mode = 'source'
    await dismiss()
    if (mode !== 'preview') editor?.focus()
  }

  async function run(job: () => Promise<unknown>) {
    if (busy) return
    const previous = generation
    const focused = document.activeElement
    busy = true
    error = ''
    showRawHelp = false
    try { await job() }
    catch (e) { error = String(e).replace(/^Error: /, '') }
    finally {
      busy = false
      await tick()
      if (previous !== generation || focused?.closest('.cm-editor')) editor?.focus()
      else if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.focus()
    }
  }
  function composing() {
    return editor?.composing() || (composingField && composingField === document.activeElement)
  }
  function transition(job: () => Promise<void>) {
    if (busy || modal || composing()) return
    properties?.commit()
    if (dirty) { pending = job; show('confirm') }
    else void run(job)
  }
  async function confirmChange(keep: boolean) {
    if (closing) return
    const job = pending
    await dismiss()
    void run(async () => { if (!keep || await save()) await job?.() })
  }
  function action(id: string) {
    if (busy || modal || composing()) return
    menu?.hidePopover()
    properties?.commit()
    switch (id) {
      case 'new': transition(async () => replace('', null)); break
      case 'guide': transition(async () => replace(guideText, null, true)); break
      case 'open': case 'folder': transition(() => choose(id === 'folder')); break
      case 'quit': transition(native.finish); break
      case 'reload': if (file) transition(() => open(file!.id, file!.path)); break
      case 'save': case 'copyAs': void run(() => save(id === 'copyAs')); break
      case 'settings': show('settings'); break
      case 'metadata': metadata = !metadata; break
      case 'source': case 'split': case 'preview':
        mode = id
        if (mode !== 'preview') void tick().then(() => editor?.focus())
        break
      case 'focus': focusMode = !focusMode; break
      case 'raw':
        try { openRaw() } catch (e) { error = String(e) }
        break
      default:
        for (const addon of addons) addon.commands?.find(command => command.id === id)?.run(draft)
    }
  }

  function contextItems(target: Element, event: MouseEvent) {
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return fieldMenu(target)
    if (modal || target.closest('#more')) return []
    const item = (label: string, id: string, enabled = true) => command(label, () => action(id), enabled)
    const reveal = (id: string, relative: string, folder = false) =>
      command('在访达中显示', () => run(() => native.reveal(id, relative, folder)))
    const toggleFolders = command(folders ? '收起文件夹栏' : '展开文件夹栏', () => togglePane('folders'))
    const toggleDocuments = command(documents ? '收起文档列表' : '展开文档列表', () => togglePane('documents'))
    const settings = item('写作设置…', 'settings')
    const properties = item(metadata ? '收起文档属性' : '展开文档属性', 'metadata', !draft.issue)
    const views = modes.filter(m => m.id !== mode).map(m => item('切换到' + m.label, m.id))
    const focus = item(focusMode ? '退出专注模式' : '专注写作', 'focus')
    const scope = workspace
    if (target.closest('.folders, .folder-toggle')) {
      const directory = target.closest<HTMLElement>('[data-directory]')?.dataset.directory
      if (scope && directory != null) {
        return sections(
          [command(directory === path ? '刷新文件夹' : '进入文件夹', () => run(() => navigate(directory))),
            command('在此新建文档', () => transition(async () => { await navigate(directory); replace('', null) }))],
          [reveal(scope.id, directory, true)])
      }
      return sections(
        [item('打开文件夹…', 'folder'), item('打开文件…', 'open')],
        [scope && command('刷新工作区', () => run(() => navigate(path))), scope && reveal(scope.id, '', true)],
        [toggleFolders, settings])
    }
    const name = target.closest<HTMLElement>('[data-document]')?.dataset.document
    if (scope && name) {
      return sections([command('打开文档', () => transition(() => open(scope.id, name))), reveal(scope.id, name)],
        [item('新建文档', 'new')])
    }
    if (target.closest('.document.current, .status')) {
      const current = file
      return sections(
        [item('保存', 'save', !draft.issue), item('另存为…', 'copyAs', !draft.issue)],
        [properties, item('原始文件…', 'raw')],
        [current && reveal(current.id, current.path), current && item('重新打开磁盘版本', 'reload')])
    }
    if (target.closest('.documents, .list-toggle')) {
      return sections([item('新建文档', 'new'), item('打开文件…', 'open')],
        [scope && command('刷新文档列表', () => run(() => navigate(path))), scope && reveal(scope.id, path, true)],
        [toggleDocuments])
    }
    if (target.closest('.source')) return sections(editor?.sourceMenu(event) ?? [], views)
    if (target.closest('article')) return sections(editor?.previewMenu() ?? [], views, [focus, settings])
    if (target.closest('.properties')) {
      const index = target.closest<HTMLElement>('[data-tag]')?.dataset.tag
      return sections([index != null && command('移除标签', () => draft.fields.tags.splice(Number(index), 1)),
        command('编辑摘要', () => document.getElementById('summary')?.focus()),
        command('添加标签', () => document.getElementById('tag-input')?.focus())], [properties])
    }
    if (target.closest('.outline')) {
      const line = target.closest<HTMLElement>('[data-line]')?.dataset.line
      return sections([line != null && command('跳转到标题', () => editor?.jump(Number(line))),
        command('关闭大纲', () => outline = false)])
    }
    return sections(views, [properties, !focusMode && command(outline ? '关闭大纲' : '显示大纲', () => outline = !outline)],
      [toggleFolders, toggleDocuments, focus], [settings])
  }

  function contextMenu(event: MouseEvent) {
    event.preventDefault()
    if (busy || closing || composing() || !(event.target instanceof Element)) return
    const items = contextItems(event.target, event)
    if (!items.length) return
    if (import.meta.env.DEV && !modal) {
      items.push({ item: 'Separator' }, command('Reload', () => transition(async () => location.reload())))
    }
    void popup(event, items).catch(e => { error = '无法打开右键菜单。' + String(e) })
  }
</script>

<svelte:window bind:innerWidth={screenWidth} oncontextmenu={contextMenu}
  oncompositionstart={e => composingField = e.target} oncompositionend={() => composingField = null}
  onfocusout={e => { if (composingField === e.target) composingField = null }}
  ondragover={e => e.preventDefault()} ondrop={e => e.preventDefault()}/>
<svelte:head><title>{dirty ? '● ' : ''}{title} — Markdown Publisher</title></svelte:head>

{#snippet paneToggle(pane: 'folders' | 'documents', label: string, expanded: boolean)}
  <button class="icon pane-toggle" class:folder-toggle={pane === 'folders'} class:list-toggle={pane === 'documents'}
    title={(expanded ? '收起' : '展开') + label} aria-label={label} aria-controls={pane} aria-expanded={expanded}
    onclick={() => togglePane(pane)}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2.5"/>
      <path d="M9 4v16H4.5A2.5 2.5 0 0 1 2 17.5v-11A2.5 2.5 0 0 1 4.5 4Z" fill="currentColor"/>
    </svg>
  </button>
{/snippet}

<div class="app" class:compact class:obscured={!!modal && !closing} inert={busy}
  style:--face={prefs.font === 'wenkai' ? "'LXGW WenKai', STKaiti, serif" : 'system-ui, sans-serif'}
  style:--font-size={prefs.size + 'px'} style:--spacing={prefs.spacing} style:--measure={prefs.width + 'px'}>
  {@render paneToggle('folders', '文件夹栏', folders)}
  <Sidebar {workspace} {entries} {path} {file} {title} {guide} {dirty} {action} {folders} {documents}
    bind:folderWidth={prefs.folderWidth} bind:documentWidth={prefs.documentWidth}
    navigate={dir => run(() => navigate(dir))} open={name => transition(() => open(workspace!.id, name))}/>
  <main>
    <header class="top toolbar" class:system={!folders && !documents} data-tauri-drag-region>
      <div class="title">
        <h1><span class="sr">{title}</span><input aria-label="文档标题" title={title} placeholder={inferred} disabled={!!draft.issue} bind:value={draft.fields.title}
          onkeydown={e => { if (e.key === 'Enter' && !e.isComposing) editor?.focus() }}/></h1>
        <button class="icon disclosure" title="文档属性 ⇧⌘I" aria-label="文档属性" aria-expanded={metadata && !draft.issue} aria-controls="properties" disabled={!!draft.issue} onclick={() => action('metadata')}><ChevronDown size={14}/></button>
      </div>
      <div class="drag-space" data-tauri-drag-region></div>
      <div class="tools">
        {#each addons as addon}{#if addon.toolbar}<addon.toolbar {draft}/>{/if}{/each}
        {@render paneToggle('documents', '文档列表', documents)}
        {#each modes as option, i}
          <button class="icon" aria-label={option.label} title={option.label + ' ⌘' + (i + 1)} aria-pressed={mode === option.id} onclick={() => action(option.id)}><option.icon/></button>
        {/each}
        <button class="icon" title="大纲" aria-label="大纲" aria-pressed={outline} onclick={() => outline = !outline}><ListTree/></button>
        <button class="icon" title="更多" aria-label="更多" popovertarget="more"><Ellipsis size={19}/></button>
      </div>
    </header>
    <div id="more" bind:this={menu} popover="auto" class="menu">
      <button onclick={() => action('new')}><SquarePen/>新建文档<kbd>⌘N</kbd></button>
      <button onclick={() => action('open')}><FileText/>打开文件…<kbd>⌘O</kbd></button>
      <button onclick={() => action('folder')}><FolderOpen/>打开文件夹…<kbd>⇧⌘O</kbd></button>
      <hr/>
      <button onclick={() => action('save')} disabled={!!draft.issue} aria-label="保存"><Save/>保存<kbd>⌘S</kbd></button>
      <button onclick={() => action('copyAs')} disabled={!!draft.issue}><CopyPlus/>另存为…<kbd>⇧⌘S</kbd></button>
      <button onclick={() => action('reload')} disabled={!file}><RefreshCw/>重新打开磁盘版本</button>
      <button onclick={() => action('raw')}><FileCode2/>原始文件…</button>
      <hr/>
      <button onclick={() => action('focus')}>{#if focusMode}<Minimize2/>{:else}<Maximize2/>{/if}{focusMode ? '退出专注' : '专注写作'}<kbd>⇧⌘F</kbd></button>
      <button onclick={() => action('settings')}><Settings2/>写作设置…<kbd>⌘,</kbd></button>
      <button onclick={() => action('guide')}><FileText/>使用指南</button>
      {#each addons as addon}{#each addon.commands ?? [] as command}<button onclick={() => action(command.id)}>{command.label}</button>{/each}{/each}
    </div>
    <div class="property-panel" id="properties" inert={!metadata || !!draft.issue}>
      <div>
        <Properties bind:this={properties} bind:fields={draft.fields}/>
        {#each addons as addon}{#if addon.profile?.properties}<addon.profile.properties {draft}/>{/if}{/each}
      </div>
    </div>
    {#if error || draft.issue}
      <div role="alert" class="notice"><CircleAlert size={16}/><span>{error || '无法确认开头的 YAML，已只读打开。可修复原文或整篇按正文编辑。'}</span>
        {#if draft.issue}<button onclick={() => action('raw')}>查看并修复</button>
        {:else if showRawHelp}<button onclick={() => action('raw')}>原始文件…</button>
        {:else}
          {#if file && dirty}<button onclick={() => action('copyAs')}>另存为</button>{/if}
          <button class="icon" aria-label="关闭提示" onclick={() => error = ''}><X size={14}/></button>
        {/if}
      </div>
    {/if}
    <div class="body">
      {#key generation}
        <Editor bind:this={editor} body={draft.body} {mode} readonly={!!draft.issue || busy}
          onChange={body => draft.body = body} onCursor={(r, c) => { row = r; column = c }}/>
      {/key}
      {#each addons as addon}{#if addon.panel && !focusMode}<addon.panel {draft}/>{/if}{/each}
      <div class="outline-slot" inert={!outline || focusMode}>
        <aside class="outline">
          <div>大纲<button class="icon" aria-label="关闭大纲" onclick={() => outline = false}><X size={14}/></button></div>
          {#each headings as h}<button class="row" data-line={h.line} style:padding-left={8 + (h.level - 1) * 12 + 'px'} onclick={() => editor?.jump(h.line)}><span>{h.text}</span></button>
          {:else}<p class="empty">还没有 # 标题</p>{/each}
        </aside>
      </div>
    </div>
    <footer class="status" aria-live="off">
      {#if file}<span class="filename" title={file.path}>{basename(file.path)}</span>{/if}
      <span class="state">{#if dirty}<i></i>未保存{:else if file}<Check size={13}/>已保存{:else if guide}使用指南{:else}新文档{/if}</span>
      <span class="space"></span>
      <span>{draft.body.replace(/\s/g, '').length.toLocaleString()} 字符</span>
      {#if mode !== 'preview'}<span class="position">第 {row} 行，第 {column} 列</span>{/if}
      <button class="icon" title="切换专注模式 ⇧⌘F" aria-label="切换专注模式" onclick={() => action('focus')}>{#if focusMode}<Minimize2 size={14}/>{:else}<Maximize2 size={14}/>{/if}</button>
    </footer>
  </main>
</div>

<dialog bind:this={dialog} aria-label={modal === 'settings' ? '写作设置' : modal === 'raw' ? '原始文件' : '保存更改'} class:raw={modal === 'raw'} class:closing
  oncancel={event => { event.preventDefault(); void dismiss() }}>
  {#if modal === 'settings'}<Settings bind:prefs close={dismiss}/>
  {:else if modal === 'confirm'}
    <div class="dialog-heading"><strong>保存对「{title}」的更改？</strong></div>
    <p>继续前可以保存当前文档，放弃的更改无法恢复。</p>
    <div class="dialog-actions">
      <button onclick={dismiss}>取消</button>
      <button class="danger" onclick={() => confirmChange(false)}>放弃更改</button>
      <button class="primary" onclick={() => confirmChange(true)}>保存</button>
    </div>
  {:else if modal === 'raw'}
    <div class="dialog-heading"><strong>原始文件</strong><span>应用后按 ⌘S 保存</span></div>
    {#if recovery}
      <p>下方已将 {recovery.keys.join('、')} 恢复为原值，保留正文和其他属性的改动。应用后生效，取消将保留当前编辑。</p>
    {:else if canUseLiteral}
      <p>如果开头是 Markdown 分隔线，可将整篇作为正文。本次打开期间不拆分属性，重新打开时会重新判断。</p>
    {/if}
    {#if rawError}<p role="alert" class="danger">{rawError}</p>{/if}
    <textarea bind:value={raw} aria-label="原始 Markdown" spellcheck="false"></textarea>
    <div class="dialog-actions">
      <button onclick={dismiss}>取消</button>
      {#if canUseLiteral}
        <button onclick={() => applyRaw(true)}>整篇按正文编辑</button>
      {/if}
      <button class="primary" onclick={() => applyRaw()}>{recovery ? '恢复属性并应用' : '应用'}</button>
    </div>
  {/if}
</dialog>
