<script lang="ts">
  import { Plus, Tag, TextAlignStart, X } from '@lucide/svelte'
  import type { Fields } from '../lib/document'

  let { fields = $bindable() }: { fields: Fields } = $props()
  let pending = $state('')
  let input: HTMLInputElement

  export function commit() {
    for (const tag of pending.split(/[,，]/).map(t => t.trim()).filter(Boolean))
      if (!fields.tags.includes(tag)) fields.tags.push(tag)
    pending = ''
  }

  function onKey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (['Enter', ',', '，'].includes(event.key)) {
      event.preventDefault()
      commit()
    } else if (event.key === 'Backspace' && !pending && !event.repeat) {
      fields.tags.pop()
    }
  }
</script>

<div class="properties">
  <label for="summary"><TextAlignStart size={15}/>摘要</label>
  <div class="summary" data-value={fields.description}>
    <textarea id="summary" rows="1" placeholder="用一两句话概括文章内容…" bind:value={fields.description}></textarea>
  </div>
  <label for="tag-input"><Tag size={15}/>标签</label>
  <div class="tags">
    {#each fields.tags as tag, index}
      <span class="tag" data-tag={index}>
        <span>{tag}</span>
        <button title={'移除标签「' + tag + '」'} aria-label={'移除标签 ' + tag}
          onclick={() => { fields.tags.splice(index, 1); input.focus() }}><X size={12}/></button>
      </span>
    {/each}
    <div class="tag-input">
      <Plus size={14}/>
      <input id="tag-input" bind:this={input} bind:value={pending} onblur={commit} onkeydown={onKey}
        placeholder="添加标签" aria-describedby="tag-hint"/>
      <span id="tag-hint">回车或逗号确认</span>
    </div>
  </div>
</div>

<style>
  .properties {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    align-items: start;
    gap: 6px 18px;
    padding: 11px 22px 13px;
    background: color-mix(in srgb, var(--list) 75%, var(--paper));
    border-bottom: 1px solid var(--line);
    max-height: 36vh;
    overflow: auto;
    font-size: 13px;
  }
  label {
    display: flex;
    gap: 7px;
    align-items: center;
    height: 32px;
    color: var(--quiet);
    font-size: 12px;
    transition: color var(--quick);
  }
  label:has(+ :focus-within) { color: var(--accent); }
  .summary, .tag-input {
    border-radius: 6px;
    outline: 1px solid transparent;
    transition: background-color var(--quick), outline-color var(--quick);
  }
  .summary:hover, .tag-input:hover { background-color: var(--hover); }
  .summary:focus-within, .tag-input:focus-within {
    background-color: var(--paper);
    outline-color: color-mix(in srgb, var(--accent) 46%, transparent);
  }
  /* Match the editable value's wraps, including the final empty line, on WebKit. */
  .summary { position: relative; max-height: 92px; overflow: hidden; }
  .summary::after, textarea {
    display: block;
    border-block: 6px solid transparent;
    padding-inline: 9px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 20px;
  }
  .summary::after { content: attr(data-value) " "; visibility: hidden; }
  textarea { position: absolute; inset: 0; width: 100%; height: 100%; resize: none; }
  .tags, .tag, .tag-input { display: flex; align-items: center; min-width: 0; }
  .tags { flex-wrap: wrap; gap: 5px 6px; min-height: 32px; }
  .tag {
    max-width: 100%;
    gap: 3px;
    padding: 3px 4px 3px 9px;
    border-radius: 6px;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--paper));
    font-size: 12px;
    animation: appear var(--quick) ease-out;
    transition: background-color var(--quick);
  }
  .tag > span { overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .tag button { flex: none; justify-content: center; width: 19px; height: 19px; opacity: .72; border-radius: 4px; }
  .tag button:hover { opacity: 1; }
  .tag-input {
    flex: 0 1 96px;
    padding: 0 8px;
    height: 28px;
    gap: 4px;
    color: var(--quiet);
    transition: flex-basis var(--panel-time) var(--ease-out), background-color var(--quick), outline-color var(--quick);
  }
  .tag-input:focus-within { flex-basis: 260px; }
  .tag-input input { width: 100%; color: var(--ink); }
  .tag-input span { font-size: 11px; white-space: nowrap; opacity: 0; width: 0; overflow: hidden; transition: opacity var(--quick); }
  .tag-input:focus-within span { width: auto; flex-shrink: 0; opacity: 1; }
  @container editor (max-width: 495px) {
    .properties { padding-inline: 12px; column-gap: 8px; }
    .tag-input span { display: none; }
  }
</style>
