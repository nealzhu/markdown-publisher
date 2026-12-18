import { isTauri } from '@tauri-apps/api/core'
import { LogicalPosition } from '@tauri-apps/api/dpi'
import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from '@tauri-apps/api/menu'

type Item = MenuItemOptions | PredefinedMenuItemOptions
type Option = Item | false | undefined | null

export function command(text: string, action: () => void, enabled = true, accelerator?: string): MenuItemOptions {
  return { text, action, enabled, accelerator }
}

// AppKit routes these to the current field, including secure clipboard operations.
export function edit(item: 'Undo' | 'Redo' | 'Cut' | 'Copy' | 'Paste' | 'SelectAll'): PredefinedMenuItemOptions {
  const labels = { Undo: '撤销', Redo: '重做', Cut: '剪切', Copy: '拷贝', Paste: '粘贴', SelectAll: '全选' }
  return { item, text: labels[item] }
}

export function sections(...groups: Option[][]): Item[] {
  const items: Item[] = []
  for (const group of groups) {
    const visible = group.filter((entry): entry is Item => !!entry)
    if (!visible.length) continue
    if (items.length) items.push({ item: 'Separator' })
    items.push(...visible)
  }
  return items
}

export function fieldMenu(field: HTMLInputElement | HTMLTextAreaElement) {
  if (field.disabled || field.type === 'range') return []
  field.focus({ preventScroll: true })
  const writable = !field.readOnly
  return sections(
    [writable && edit('Undo'), writable && edit('Redo')],
    [writable && edit('Cut'), edit('Copy'), writable && edit('Paste'), edit('SelectAll')],
  )
}

// popup() may resolve before selection. Keep callbacks alive until the next menu.
let current: Menu | undefined
const actions = new Map<string, () => void>()
let sequence = 0
export function dispatchContext(id: string) {
  const action = actions.get(id)
  if (!action) return
  actions.clear()
  action()
}

export async function popup(event: MouseEvent, items: Item[]) {
  if (!isTauri() || !items.length) return
  const id = ++sequence
  actions.clear()
  const options = items.map((entry, index) => {
    if ('item' in entry) return entry
    const { action, ...props } = entry
    const key = 'ctx-' + id + '-' + index
    if (action && entry.enabled !== false) actions.set(key, () => action(key))
    return { ...props, id: key }
  })
  const previous = current
  current = undefined
  await previous?.close()
  const menu = await Menu.new({ items: options })
  if (id !== sequence) return menu.close()
  current = menu
  await menu.popup(new LogicalPosition(event.clientX, event.clientY))
}
