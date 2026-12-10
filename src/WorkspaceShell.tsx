import type { ReactNode } from 'react'
import { ArrowDownToLine, Film, Fingerprint, House, Package, ScanLine, Settings, Video } from 'lucide-react'

export const navigation = {
  overview: { label: '工作台', icon: House },
  embed: { label: '录像导出', icon: ArrowDownToLine },
  playback: { label: '历史录像调阅', icon: Video },
  package: { label: '在线外发包', icon: Package },
  extract: { label: '样本提取', icon: ScanLine },
  trace: { label: '溯源查档', icon: Fingerprint },
  connect: { label: '连接设置', icon: Settings },
}

export type WorkspaceView = keyof typeof navigation

export function WorkspaceShell<View extends WorkspaceView>({ view, items, navigate, controls, children }: {
  view: View
  items: readonly View[]
  navigate: (view: View) => void
  controls: ReactNode
  children: ReactNode
}) {
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><Film size={20} strokeWidth={1.7} aria-hidden="true" /><strong>录像水印工作台</strong></div>
      <nav aria-label="主导航">
        {items.map((key) => {
          const { label, icon: Icon } = navigation[key]
          return <button type="button" key={key} className="nav-link"
            aria-current={view === key ? 'page' : undefined} onClick={() => navigate(key)}>
            <Icon size={17} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span>
          </button>
        })}
      </nav>
    </aside>
    <div className="body">
      <header className="topbar">
        <div className="topbar-right">{controls}</div>
      </header>
      {children}
    </div>
  </div>
}
