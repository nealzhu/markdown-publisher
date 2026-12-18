export const defaults = {
  theme: 'system', font: 'wenkai', size: 18, spacing: 1.85, width: 740,
  folders: true, documents: true, folderWidth: 210, documentWidth: 242,
}
const key = 'writer-preferences'
export function loadPreferences(): typeof defaults {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? '{}') } }
  catch { return { ...defaults } }
}
export function storePreferences(prefs: typeof defaults) {
  try { localStorage.setItem(key, JSON.stringify(prefs)) } catch { /* Preferences can be session-only. */ }
}
