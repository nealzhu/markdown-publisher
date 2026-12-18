import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'

export const syntax = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.comment, tags.punctuation], class: 'md-mark' },
  { tag: tags.heading, class: 'md-heading' },
  { tag: tags.quote, class: 'md-quote' },
  { tag: tags.emphasis, class: 'md-emphasis' },
  { tag: tags.strong, class: 'md-strong' },
  { tag: tags.strikethrough, class: 'md-strike' },
  { tag: [tags.link, tags.url, tags.string], class: 'md-link' },
  { tag: [tags.monospace, tags.labelName], class: 'md-code' },
]))
