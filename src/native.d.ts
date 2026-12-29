interface Window {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableStream<Blob>> }>
  ShanheFiles?: {
    painted?(): void
    begin(name: string): void
    append(base64: string): void
    finish(): void
    printDocument(): void
    setNight(dark: boolean): void
  }
  chrome?: {
    webview?: {
      postMessage(command: `local:${string}` | `pdf:${string}` | 'library' | 'library-active' | 'library-inactive' | 'open' | 'ready' | 'painted' | 'minimize' | 'maximize' | 'close' | 'close-approved' | 'day' | 'night'): void
      addEventListener(event: 'message', callback: (event: MessageEvent) => void): void
      removeEventListener(event: 'message', callback: (event: MessageEvent) => void): void
    }
  }
}
