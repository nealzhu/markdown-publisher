import { CodeXml, Eye } from '@lucide/svelte'
import SplitViewIcon from '../components/SplitViewIcon.svelte'

export const modes = [
  { id: 'source', label: '源码', icon: CodeXml },
  { id: 'split', label: '分栏', icon: SplitViewIcon },
  { id: 'preview', label: '预览', icon: Eye }
] as const
export type Mode = typeof modes[number]['id']
