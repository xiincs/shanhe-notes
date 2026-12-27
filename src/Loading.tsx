export function Loading({ children }: { children: string }) {
  return (
    <span className="note-loading" role="status" aria-label={children}>
      <span className="loader-mark" aria-hidden="true" />
    </span>
  )
}
