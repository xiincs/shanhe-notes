// Never route a local request to the server, including when offline storage fails.
export const packaged = import.meta.env.MODE === 'device'
export const device = packaged || /^\/local(?:\/|$)/.test(location.pathname)
export const base = device && !packaged ? '/local' : ''
export const localFiles = packaged && !!window.chrome?.webview && location.hash === '#local-files'
export const libraryWindow = packaged && !!window.chrome?.webview && location.hash === '#library'
export const cloud =
  !localFiles &&
  packaged && !!localStorage.getItem('shanhe:session') && (libraryWindow || localStorage.getItem('shanhe:library') !== 'local')
export const storageKey = (key: string) =>
  localFiles ? 'shanhe:files:' + key : cloud ? 'shanhe:cloud:' + key : device ? 'shanhe:device:' + key : 'shanhe:' + key
