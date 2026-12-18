import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'

function luminance(hex: string) {
  const [r, g, b] = hex.match(/../g)!.map(pair => parseInt(pair, 16) / 255)
    .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
  return .2126 * r + .7152 * g + .0722 * b
}

for (const [index, theme] of ['light', 'dark'].entries()) {
  test(theme + ' syntax and selected text meet 4.5:1', () => {
    const css = ['style', 'syntax'].map(name => readFileSync('src/' + name + '.css', 'utf8').split('}')[index]).join('\n')
    const colors = Object.fromEntries([...css.matchAll(/--([\w-]+): #([\da-f]{3,6});/g)].map(([, key, hex]) =>
      [key, luminance(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex)]))
    const inline = ['md-emphasis','md-strong','md-combined','md-strike']
    expect(new Set(inline.map(key => colors[key])).size).toBe(inline.length)
    for (const key of ['ink','quiet','md-mark','md-quote','md-heading','md-link','md-code', ...inline, 'md-selection']) {
      const a = key === 'md-selection' ? colors.ink : colors.paper
      const b = colors[key]
      expect((Math.max(a,b) + .05) / (Math.min(a,b) + .05), key).toBeGreaterThanOrEqual(4.5)
    }
    const styles = readFileSync('src/preview.css', 'utf8')
    const codeColors = [...styles.matchAll(/article pre \.code-[\w-]+ \{ color: var\(--([\w-]+)\)/g)]
    expect(codeColors.length).toBeGreaterThan(0)
    for (const [,key] of codeColors) {
      const a = colors.rail
      const b = colors[key]
      expect((Math.max(a,b) + .05) / (Math.min(a,b) + .05), 'code ' + key).toBeGreaterThanOrEqual(4.5)
    }
  })
}
