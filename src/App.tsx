import { useEffect, useRef, useState } from 'react'
import {
  Activity, ArrowDownToLine, ChevronRight, CircleCheck,
  Clapperboard, FileVideo, Fingerprint, FlaskConical, LayoutDashboard, ScanLine,
  ShieldCheck, X,
} from 'lucide-react'
import type { Account } from './api'
import { BackendConnection } from './BackendConnection'
import { createDemoApi, demoEntries, type DemoRole, type JobEntry } from './mock'
import { formatDate, JobResult, jobLabels, Notice, Status, TaskForm, TraceLookup } from './views'

const navigation = {
  overview: { label: '工作台', icon: LayoutDashboard },
  embed: { label: '录像导出', icon: ArrowDownToLine },
  extract: { label: '样本提取', icon: ScanLine },
  trace: { label: '溯源查档', icon: Fingerprint },
}
type View = keyof typeof navigation
const pageDescriptions = {
  embed: '为授权分发的录像生成带水印的副本。',
  extract: '提交待查片段，读取其中的水印候选编号。',
  trace: '按水印编号查询对应的分发副本及申请记录。',
}

function Dashboard({ entries, navigate, onDetail }: {
  entries: JobEntry[]
  navigate: (view: View) => void
  onDetail: (entry: JobEntry) => void
}) {
  const [filter, setFilter] = useState<'all' | 'embed' | 'extract'>('all')
  const visible = entries.filter((entry) => filter === 'all' || filter === entry.job.type)
  const stats = [
    { label: '任务总数', count: entries.length, icon: Clapperboard, color: 'blue' },
    { label: '处理中', count: entries.filter(({ job }) => job.status === 'queued' || job.status === 'running').length, icon: Activity, color: 'violet' },
    { label: '已完成', count: entries.filter(({ job }) => job.status === 'succeeded').length, icon: CircleCheck, color: 'green' },
  ]

  return <>
    <section className="hero">
      <div className="hero-copy">
        <h1>监控视频水印溯源</h1>
        <p>为分发录像嵌入水印，从外泄片段找回分发记录。</p>
        <div className="actions">
          <button className="button hero-primary" onClick={() => navigate('embed')}><ArrowDownToLine size={17} /> 新建导出任务</button>
          <button className="button hero-secondary" onClick={() => navigate('extract')}><ScanLine size={17} /> 提取水印</button>
        </div>
      </div>
    </section>
    <section className="stats" aria-label="任务统计">
      {stats.map(({ label, count, icon: Icon, color }) => <div className="stat" key={label}>
        <div className={'stat-icon ' + color}><Icon size={23} strokeWidth={1.8} /></div>
        <div><p>{label}</p><strong>{count}</strong></div>
      </div>)}
    </section>
    <section className="panel tasks">
      <div className="panel-title tasks-title">
        <div><h2>近期任务</h2><p>当前会话中的演示任务和状态</p></div>
        <label className="filters"><span className="sr-only">按任务类型筛选</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
            <option value="all">全部类型</option><option value="embed">加水印导出</option><option value="extract">样本提取</option>
          </select>
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">文件名称</th><th scope="col">任务类型</th><th scope="col">状态</th><th scope="col">提交时间</th><th scope="col"><span className="sr-only">操作</span></th></tr></thead>
          <tbody>
            {visible.map((entry) => <tr key={entry.job.job_id}>
              <td><div className="table-file"><span><FileVideo size={16} /></span><strong title={entry.filename}>{entry.filename}</strong></div></td>
              <td>{jobLabels[entry.job.type]}</td><td><Status job={entry.job} /></td>
              <td className="table-date">{formatDate(entry.submittedAt)}</td>
              <td><button className="text-button detail-link" onClick={() => onDetail(entry)}>详情 <ChevronRight size={14} /></button></td>
            </tr>)}
            {!visible.length && <tr><td colSpan={5}>暂无符合条件的任务。</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  </>
}

export default function App() {
  const [role, setRole] = useState<DemoRole>('operator')
  const [mode, setMode] = useState<'demo' | 'backend'>('demo')
  const modeSelector = <select className="mode" aria-label="运行模式" value={mode}
    onChange={(event) => setMode(event.target.value === 'backend' ? 'backend' : 'demo')}>
    <option value="demo">模拟模式</option>
    <option value="backend">真实模式</option>
  </select>

  if (mode === 'backend') return <div className="body">
    <header className="topbar">
      <div className="breadcrumbs"><strong>录像水印工作台</strong></div>
      {modeSelector}
    </header>
    <BackendConnection />
  </div>

  return <Workspace key={role} role={role} onRoleChange={setRole} modeSelector={modeSelector} />
}

function Workspace({ role, onRoleChange, modeSelector }: {
  role: DemoRole
  onRoleChange: (role: DemoRole) => void
  modeSelector: React.ReactNode
}) {
  const [api] = useState(() => createDemoApi(role))
  const [view, setView] = useState<View>('overview')
  const [entries, setEntries] = useState(() => role === 'operator' ? demoEntries : [])
  const [account, setAccount] = useState<Account>()
  const [accountError, setAccountError] = useState(false)
  const [traceTarget, setTraceTarget] = useState({ id: '', sequence: 0 })
  const [detailId, setDetailId] = useState<string>()
  const dialog = useRef<HTMLDialogElement>(null)
  const detail = entries.find(({ job }) => job.job_id === detailId)

  useEffect(() => {
    let active = true
    api.me().then((profile) => { if (active) setAccount(profile) })
      .catch(() => { if (active) setAccountError(true) })
    return () => { active = false }
  }, [api])

  useEffect(() => {
    if (detailId && !dialog.current?.open) dialog.current?.showModal()
  }, [detailId])

  function navigate(next: View) {
    setView(next)
    window.scrollTo(0, 0)
  }

  function upsert(entry: JobEntry) {
    setEntries((current) => [
      entry, ...current.filter(({ job }) => job.job_id !== entry.job.job_id),
    ].sort((a, b) => b.submittedAt - a.submittedAt))
  }

  function openTrace(id: string) {
    dialog.current?.close()
    setTraceTarget(({ sequence }) => ({ id, sequence: sequence + 1 }))
    navigate('trace')
  }

  const canTrace = account?.permissions.includes('trace:read') ?? false
  const onDetail = (entry: JobEntry) => setDetailId(entry.job.job_id)

  return <div className="app-shell">
    <aside className="sidebar">
      <button type="button" className="brand" onClick={() => navigate('overview')}>
        <span className="brand-mark"><ShieldCheck size={24} strokeWidth={2} /></span>
        <span><strong>录像水印工作台</strong><small>VIDEO TRACE</small></span>
      </button>
      <div className="sidebar-label">工作区</div>
      <nav aria-label="主导航">
        {(Object.keys(navigation) as View[]).map((key) => {
          const { label, icon: Icon } = navigation[key]
          return <button type="button" key={key} className={view === key ? 'nav-link active' : 'nav-link'}
            aria-current={view === key ? 'page' : undefined} onClick={() => navigate(key)}>
            <Icon size={19} strokeWidth={1.8} /> <span>{label}</span>
          </button>
        })}
      </nav>
      <div className="sidebar-foot"><FlaskConical size={17} /> <span>模拟处理 · 本地演示</span></div>
    </aside>
    <div className="body">
      <header className="topbar">
        <div className="breadcrumbs"><span>工作区</span><ChevronRight size={14} /><strong>{navigation[view].label}</strong></div>
        <div className="topbar-right">{modeSelector}<div className="account">
          <select aria-label="模拟账号" title={account?.account_id} value={role}
            onChange={(event) => onRoleChange(event.target.value as DemoRole)}>
            <option value="operator">全部权限</option>
            <option value="exporter">导出账号</option>
            <option value="investigator">调查账号</option>
          </select>
        </div></div>
      </header>
      <main>
        {accountError && <Notice error>演示账号加载失败，请刷新页面。</Notice>}
        {view === 'overview' ? <Dashboard entries={entries} navigate={navigate} onDetail={onDetail} /> : <div className="page-heading">
          <h1>{navigation[view].label}</h1><p>{pageDescriptions[view]}</p>
        </div>}
        <div hidden={view !== 'embed'}>
          <TaskForm api={api} type="embed" onJob={upsert} onTrace={openTrace}
            allowed={account?.permissions.includes('watermark:embed') ?? false} canTrace={canTrace} />
        </div>
        <div hidden={view !== 'extract'}>
          <TaskForm api={api} type="extract" onJob={upsert} onTrace={openTrace}
            allowed={account?.permissions.includes('watermark:extract') ?? false} canTrace={canTrace} />
        </div>
        {view === 'trace' && <TraceLookup key={traceTarget.sequence} api={api} initial={traceTarget.id} allowed={canTrace} />}
        <footer><ShieldCheck size={16} /> 模拟模式下，所选视频仅用于本机演示，成品和查档结果均为模拟数据。</footer>
      </main>
    </div>
    <dialog ref={dialog} onClose={() => setDetailId(undefined)} aria-labelledby="detail-title">
      {detail && <>
        <div className="dialog-head"><div><h2 id="detail-title">{jobLabels[detail.job.type]}</h2><p>{detail.filename}</p>
          <p>提交时间 {formatDate(detail.submittedAt)}</p></div>
          <button className="icon-button" type="button" aria-label="关闭详情" onClick={() => dialog.current?.close()}><X size={21} /></button>
        </div>
        <JobResult key={detail.job.job_id} api={api} job={detail.job} onTrace={openTrace} canTrace={canTrace} />
      </>}
    </dialog>
  </div>
}
