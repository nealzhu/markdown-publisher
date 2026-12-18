import type { Extension } from '@codemirror/state'
import type { Component } from 'svelte'
import type { Draft } from './document'
import { renderPreview } from './preview'

// Build-time hooks only. Native permissions stay outside document profiles.
export interface Addon {
  commands?: { id: string; label: string; run: (draft: Readonly<Draft>) => void }[]
  editor?: Extension
  preview?: typeof renderPreview
  profile?: { displayTitle?: (draft: Readonly<Draft>) => string; properties?: Component<{ draft: Draft }> }
  panel?: Component<{ draft: Draft }>
  toolbar?: Component<{ draft: Draft }>
  publish?: (snapshot: string) => Promise<void>
}
export const addons: Addon[] = []
