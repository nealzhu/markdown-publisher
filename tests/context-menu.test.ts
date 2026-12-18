import { expect, it, vi } from 'vitest'
import { command, dispatchContext, edit, fieldMenu, popup, sections } from '../src/lib/context-menu'

const mock = vi.hoisted(() => ({
  build: vi.fn(), close: vi.fn(), popup: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/menu', () => ({ Menu: { new: mock.build } }))

it('omits unavailable commands and empty groups without dangling separators', () => {
  const action = command('在访达中显示', vi.fn())
  expect(sections([], [undefined, false], [action], [null], [edit('Copy')], []))
    .toEqual([action, { item: 'Separator' }, { item: 'Copy', text: '拷贝' }])
})

it('targets the clicked field and omits editing commands for read-only text', () => {
  const focus = vi.fn()
  const field = { focus, readOnly: true } as unknown as HTMLTextAreaElement
  expect(fieldMenu(field)).toEqual([edit('Copy'), edit('SelectAll')])
  expect(focus).toHaveBeenCalledOnce()
})

it('dispatches only enabled commands from the latest popup and releases the previous menu', async () => {
  mock.build.mockResolvedValue({ close: mock.close, popup: mock.popup })
  const first = vi.fn(), second = vi.fn(), blocked = vi.fn()
  const click = { clientX: 31, clientY: 70 } as MouseEvent
  await popup(click, [command('打开文档', first)])
  const old = mock.build.mock.calls[0][0].items[0]
  await popup(click, [command('打开文档', second), command('保存', blocked, false), edit('Copy')])
  const [active, disabled, copy] = mock.build.mock.calls[1][0].items
  expect(mock.close).toHaveBeenCalledOnce()
  expect(copy).toEqual(edit('Copy'))
  expect(active).not.toHaveProperty('action')
  dispatchContext(old.id)
  dispatchContext(disabled.id)
  dispatchContext(active.id)
  dispatchContext(active.id)
  expect(first).not.toHaveBeenCalled()
  expect(blocked).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledOnce()
})
