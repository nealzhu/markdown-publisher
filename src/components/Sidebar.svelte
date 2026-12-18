<script lang="ts">
  import { FolderOpen, Folder, FileText, ChevronRight, ChevronDown, Settings2, SquarePen, Search, RefreshCw, Files, NotebookPen, FolderPlus } from '@lucide/svelte'
  import { basename, join, type Scope, type Entry, type OpenFile } from '../lib/native'

  let { workspace, entries, path, file, title, guide, dirty, folders, documents,
    folderWidth = $bindable(), documentWidth = $bindable(), action, navigate, open }: {
      workspace: Scope | null; entries: Entry[]; path: string; file: OpenFile | null; title: string
      guide: boolean; dirty: boolean; folders: boolean; documents: boolean; folderWidth: number; documentWidth: number
      action: (id: string) => void; navigate: (path: string) => void; open: (path: string) => void
    } = $props()

  let query = $state('')
  const segments = $derived(path ? path.split('/') : [])
  const names = $derived(entries.filter(e => !e.folder).map(e => e.name))
  const listed = $derived(file && file.id === workspace?.id && names.some(n => join(path, n) === file?.path))
  function fileLabel(name: string) {
    return name.slice(name.lastIndexOf('.') + 1).toUpperCase() + ' 文档'
  }
  const filter = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase())
  const matches = $derived(names.filter(name => filter(name) || (file?.path === join(path, name) && filter(title))))
  const showActive = $derived(!listed && (filter(title) || filter(file?.path ?? '')))
  $effect(() => { void path; void workspace; void file?.path; query = '' })

  function resize(event: PointerEvent, first: boolean) {
    const button = event.currentTarget as HTMLElement
    button.setPointerCapture(event.pointerId)
    const start = event.clientX
    const width = first ? folderWidth : documentWidth
    button.onpointermove = e => {
      if (!button.hasPointerCapture(e.pointerId)) return
      const next = width + e.clientX - start
      if (first) folderWidth = Math.max(168, Math.min(320, next))
      else documentWidth = Math.max(188, Math.min(360, next))
    }
    button.onlostpointercapture = () => { button.onpointermove = null }
  }
</script>

<div id="folders" class="pane-slot" inert={!folders} style:--preferred={folderWidth + 'px'}>
  <aside class="folders pane" aria-label="文件夹栏">
    <header class="top" data-tauri-drag-region></header>
    <div class="scroll nav">
      <button class="workspace row" title="选择工作区" onclick={() => action('folder')}>
        <NotebookPen /><strong>{workspace?.name ?? '本地工作区'}</strong><ChevronDown size={14} />
      </button>
      <button class="row" onclick={() => action('folder')}><FolderOpen />打开文件夹<kbd>⇧⌘O</kbd></button>
      <button class="row" onclick={() => action('open')}><FileText />打开文件<kbd>⌘O</kbd></button>
      {#if workspace}
        <div class="section-title">文件夹</div>
      <button class="row" class:current={!path} data-directory="" onclick={() => navigate('')}><Files /><span>{workspace.name}</span></button>
        {#each segments as segment, i}
        {@const directory = segments.slice(0, i + 1).join('/')}
        <button class="row" class:current={i === segments.length - 1} data-directory={directory} style:padding-left={Math.min(i + 1, 3) * 10 + 8 + 'px'} onclick={() => navigate(directory)}>
            <ChevronDown size={13}/><span>{segment}</span>
          </button>
        {/each}
        {#each entries.filter(e => e.folder) as entry}
        <button class="row" title={entry.name} data-directory={join(path, entry.name)} style:padding-left={Math.min(segments.length + 1, 4) * 10 + 8 + 'px'} onclick={() => navigate(join(path, entry.name))}>
            <Folder /><span>{entry.name}</span><ChevronRight size={13}/>
          </button>
        {/each}
      {:else}
        <div class="folder-hint"><FolderPlus size={23}/><p>打开本地文件夹，<br/>在这里浏览你的笔记。</p></div>
      {/if}
    </div>
    <footer><button class="row" onclick={() => action('settings')}><Settings2 />写作设置<kbd>⌘,</kbd></button></footer>
    <button class="resize" aria-label="调整文件夹栏宽度" onpointerdown={event => resize(event, true)}
      onkeydown={e => { if (e.key.startsWith('Arrow')) folderWidth = Math.max(168, Math.min(320, folderWidth + (e.key === 'ArrowLeft' ? -8 : 8))) }}></button>
  </aside>
</div>
<div id="documents" class="pane-slot" inert={!documents} style:--preferred={documentWidth + 'px'}>
  <aside class="documents pane" aria-label="文档列表">
    <header class="top" class:system={!folders} data-tauri-drag-region>
      <strong>{path ? basename(path) : '文档'}</strong>
      <div class="tools">
        {#if workspace}<button class="icon" title="刷新列表" aria-label="刷新列表" onclick={() => navigate(path)}><RefreshCw size={15}/></button>{/if}
        <button class="icon" title="新建文档 ⌘N" aria-label="新建文档" onclick={() => action('new')}><SquarePen /></button>
      </div>
    </header>
    <label class="search"><Search size={14}/><input type="search" placeholder="筛选文档" aria-label="筛选文档" bind:value={query}/></label>
    <div class="scroll list">
      {#snippet active()}
        <div class="document current" aria-current="page">
          <strong>{title}</strong>
          <small>{#if dirty}<i></i>{/if}{file ? basename(file.path) : guide ? '使用指南' : '新文档'}</small>
        </div>
      {/snippet}
      {#if showActive}{@render active()}{/if}
      {#each matches as name}
        {@const pathName = join(path, name)}
        {#if file?.id === workspace?.id && file?.path === pathName}
          {@render active()}
        {:else}
          <button class="document" title={name} data-document={pathName} onclick={() => open(pathName)}>
            <strong>{name.replace(/\.[^.]*$/, '')}</strong><small>{fileLabel(name)}</small>
          </button>
        {/if}
      {/each}
      {#if !matches.length && !showActive}<p class="empty">{query ? '没有匹配的文档' : '当前文件夹没有 Markdown 文档'}</p>{/if}
    </div>
    <footer><span>{names.length + Number(!listed)} 篇文档</span></footer>
    <button class="resize" aria-label="调整文档栏宽度" onpointerdown={event => resize(event, false)}
      onkeydown={e => { if (e.key.startsWith('Arrow')) documentWidth = Math.max(188, Math.min(360, documentWidth + (e.key === 'ArrowLeft' ? -8 : 8))) }}></button>
  </aside>
</div>
