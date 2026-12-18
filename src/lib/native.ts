import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export type Scope = { id: string; name: string; file: string | null }
export type Entry = { name: string; folder: boolean }
export type OpenFile = { id: string; path: string; version: string }
export type Snapshot = { content: string; version: string }
export const join = (parent: string, child: string) => parent ? parent + '/' + child : child
export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const native = {
  choose: (folder: boolean, workspace: string | null) => invoke<Scope | null>('choose', { folder, workspace }),
  list: (id: string, path: string) => invoke<Entry[]>('list', { id, path }),
  read: (id: string, path: string) => invoke<Snapshot>('read', { id, path }),
  reveal: (id: string, path: string, folder: boolean) => invoke<void>('reveal', { id, path, folder }),
  save: (file: OpenFile, content: string) => invoke<string>('save', { ...file, content }),
  saveNew: (directory: [string, string] | null, name: string, content: string) =>
    invoke<[Scope, string] | null>('save_new', { directory, name, content }),
  release: (id: string) => invoke<void>('release', { id }),
  finish: () => invoke<void>('finish'),
  listen: (onAction: (id: string) => void) =>
    isTauri() ? listen<string>('action', event => onAction(event.payload)) : Promise.resolve(() => {}),
}
