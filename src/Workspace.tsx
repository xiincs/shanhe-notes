import type { ReactNode } from 'react'

export function SidebarPanels({ showContents, changeTab, disabled, files, contents }: {
  showContents: boolean
  changeTab: (outline: boolean) => void
  disabled: boolean
  files: ReactNode
  contents: ReactNode
}) {
  return <>
        <div className="rail-tabs">
          <button aria-pressed={!showContents} onClick={() => changeTab(false)}>
            文件
          </button>
          <button disabled={disabled} aria-pressed={showContents} onClick={() => changeTab(true)}>
            大纲
          </button>
        </div>
        <div className="rail-panels">
          <div className="rail-panel files-panel" inert={showContents}>
            {files}
          </div>
          <div className="rail-panel contents-panel" inert={!showContents}>
            {contents}
          </div>
        </div>
  </>
}

export function PageBar({ children }: { children: ReactNode }) {
  return <header className="pagebar">{children}</header>
}
