<script lang="ts">
  import { X } from '@lucide/svelte'
  import { defaults } from '../lib/preferences'
  let { prefs = $bindable(), close }: { prefs: typeof defaults; close: () => void } = $props()
</script>
<div class="dialog-heading"><strong>写作设置</strong><button class="icon" aria-label="关闭" onclick={close}><X/></button></div>
<div class="settings">
  <label>外观<select bind:value={prefs.theme}>
    <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
  </select></label>
  <label>正文字体<select bind:value={prefs.font}>
    <option value="wenkai">霞鹜文楷 Regular</option><option value="system">系统字体</option>
  </select></label>
  <label>字号<input type="range" min="14" max="26" bind:value={prefs.size}/><output>{prefs.size} px</output></label>
  <label>行高<input type="range" min="1.4" max="2.4" step="0.05" bind:value={prefs.spacing}/><output>{prefs.spacing}</output></label>
  <label>阅读宽度<input type="range" min="520" max="1080" step="20" bind:value={prefs.width}/><output>{prefs.width} px</output></label>
</div>
<div class="dialog-actions"><button onclick={() => Object.assign(prefs, defaults)}>恢复默认</button><button class="primary" onclick={close}>完成</button></div>
