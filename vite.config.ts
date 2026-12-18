import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [svelte(), {
    name: 'wkwebview-probe',
    apply: 'serve',
    configureServer(server) {
      if (process.env.VITE_M7_PROBE === '1') {
        server.ws.on('m7:result', result => console.info('WKWebView', JSON.stringify(result)))
      }
    },
    transformIndexHtml() {
      if (process.env.VITE_M7_PROBE === '1') {
        return [{ tag: 'script', attrs: { type: 'module', src: '/tests/probe.ts' }, injectTo: 'body' }]
      }
    }
  }, {
    name: 'include-font-license',
    writeBundle({ dir }) {
      for (const file of ['OFL.txt', 'LICENSE']) {
        copyFileSync(`node_modules/lxgw-wenkai-webfont/${file}`, resolve(dir!, `WenKai-${file}`))
      }
    }
  }],
  server: {
    host: '127.0.0.1', port: 1420, strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: { target: 'safari16', reportCompressedSize: false },
  clearScreen: false
})
