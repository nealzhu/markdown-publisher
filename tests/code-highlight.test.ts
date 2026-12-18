import { expect, test } from 'vitest'
import { fenceLanguage } from '../src/lib/code-highlight'

test('fence info matches the bundled parser by name, alias or extension', async () => {
  const examples = [
    ['  TS title="app.ts" ', 'TypeScript'], ['language-js', 'JavaScript'], ['tsx', 'TSX'],
    ['py', 'Python'], ['C++', 'C++'], ['C#', 'C#'], ['rs', 'Rust'], ['sh', 'Shell'],
    ['yml', 'YAML'], ['JSON', 'JSON'], ['SQL', 'SQL'], ['go', 'Go'], ['Swift', 'Swift'],
  ]
  for (const [hint, expected] of examples) {
    const language = fenceLanguage(hint)
    expect(language?.name, hint).toBe(expected)
    expect((await language!.load()).language.parser).toBeDefined()
  }
})

test('unknown and non-code hints do not request a parser', () => {
  for (const hint of ['', 'text', 'plain', 'mermaid', 'not-js', 'constructor', '__proto__', '../js', 'https://example.com/app.js']) {
    expect(fenceLanguage(hint), hint).toBeUndefined()
  }
})
