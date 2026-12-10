import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { UserRound } from 'lucide-react'
import { ApiError, createHttpApi, type Account, type ApiClient, type Permission } from './api'
import { ExportPackagePlayback } from './ExportPackagePlayback'
import { RecordingPlayback } from './RecordingPlayback'
import { Notice, TaskForm, TraceLookup } from './views'
import { WorkspaceShell, type WorkspaceView } from './WorkspaceShell'

const permissionLabels: Record<Permission, string> = {
  'watermark:embed': '录像导出',
  'watermark:extract': '样本提取',
  'trace:read': '溯源查档',
}

const permissionViews = {
  'watermark:embed': 'embed',
  'watermark:extract': 'extract',
  'trace:read': 'trace',
} as const satisfies Record<Permission, WorkspaceView>
const permissions = Object.keys(permissionViews) as Permission[]

function availableViews(account?: Account): WorkspaceView[] {
  if (!account) return []
  const views = permissions.filter((permission) => account.permissions.includes(permission))
    .map((permission) => permissionViews[permission])
  return [...views, 'playback', 'package']
}

function accountVerificationMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return '凭证无效或已失效，请粘贴有效凭证后再验证。'
    if (error.status === 503 && error.code === 'service_unavailable') {
      return '账号验证服务暂不可用，请稍后用当前凭证重试。'
    }
  }
  return '无法验证账号，请先检查后端连接，再重试。'
}

export function BackendConnection({ modeSelector }: { modeSelector: ReactNode }) {
  const [token, setToken] = useState('')
  const [connection, setConnection] = useState<{ api: ApiClient; account: Account }>()
  const [accountError, setAccountError] = useState('')
  const [checkingAccount, setCheckingAccount] = useState(false)
  const [health, setHealth] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle')
  const [view, setView] = useState<WorkspaceView>('connect')
  const activeApi = useRef<ApiClient | undefined>(undefined)
  const account = connection?.account
  const items = availableViews(account)

  useEffect(() => () => { activeApi.current = undefined }, [])

  function navigate(next: WorkspaceView) {
    setView(next)
    window.scrollTo(0, 0)
  }

  async function checkHealth() {
    setHealth('checking')
    try {
      const result = await createHttpApi().health(AbortSignal.timeout(5000))
      setHealth(result.status === 'ok' ? 'online' : 'offline')
    } catch {
      setHealth('offline')
    }
  }

  function forgetConnection() {
    activeApi.current = undefined
    setConnection(undefined)
  }

  function changeToken(value: string) {
    forgetConnection()
    setToken(value)
    setAccountError('')
    setView('connect')
  }

  async function checkAccount(event: FormEvent) {
    event.preventDefault()
    const credential = token.trim()
    if (!credential || checkingAccount) return
    setCheckingAccount(true)
    forgetConnection()
    setAccountError('')
    try {
      const api: ApiClient = createHttpApi(credential, () => {
        if (activeApi.current !== api) return
        forgetConnection()
        setToken('')
        setAccountError('当前凭证已失效，请粘贴有效凭证后重新验证。')
        navigate('connect')
      })
      const profile = await api.me(AbortSignal.timeout(5000))
      activeApi.current = api
      setConnection({ api, account: profile })
      navigate(availableViews(profile)[0] ?? 'connect')
    } catch (error) {
      setAccountError(accountVerificationMessage(error))
    } finally {
      setCheckingAccount(false)
    }
  }

  return <WorkspaceShell view={view} items={[...items, 'connect']} navigate={navigate}
    controls={<>{modeSelector}{account && <div className="account">
      <UserRound size={16} aria-hidden="true" /><span>{account.account_id}</span>
    </div>}</>}>
  <main>
    <div hidden={view !== 'connect'}>
    <div className="page-heading">
      <h1>连接真实后端</h1>
      <p>检查后端连接并验证当前账号的操作权限。</p>
    </div>
    <div className="panel workspace-grid">
      <section className="trace-panel">
        <div className="panel-title"><h2>账号验证</h2></div>
        <form onSubmit={(event) => void checkAccount(event)}>
          <label htmlFor="backend-token">Bearer 凭证</label>
          <div className="search-row">
            <input id="backend-token" type="password" autoComplete="off" aria-describedby="credential-help" value={token}
              disabled={checkingAccount} onChange={(event) => changeToken(event.target.value)} />
            <button className="button primary" type="submit" disabled={checkingAccount || !token.trim()}>
              {checkingAccount ? '验证中…' : '验证账号'}
            </button>
          </div>
          <p className="muted" id="credential-help">
            按后端当前认证模式，粘贴启动终端提供的联调凭证或管理员签发的个人凭证。
            凭证只保留在当前页面，切回模拟模式或刷新即清除。
          </p>
          {token && <div className="actions"><button className="text-button" type="button"
            disabled={checkingAccount} onClick={() => changeToken('')}>清除凭证</button></div>}
        </form>
        {accountError && <Notice error>{accountError}</Notice>}
        {account && <div className="record" role="status">
          <dl className="record-grid">
            <div><dt>可用操作</dt><dd>{account.permissions.map((permission) => permissionLabels[permission]).join('、') || '无'}</dd></div>
          </dl>
        </div>}
      </section>
      <section className="job-output">
        <div className="panel-title"><h2>服务连接</h2></div>
        <div className="result-block">
          <button className="button secondary" disabled={health === 'checking'} onClick={() => void checkHealth()}>
            {health === 'checking' ? '检查中…' : '检查后端连接'}
          </button>
          {health === 'online' && <p role="status">后端服务可达</p>}
          {health === 'offline' && <Notice error>无法连接后端，请确认 FastAPI 已在本机 8000 端口启动。</Notice>}
        </div>
      </section>
    </div>
    </div>
    {connection && items.includes('embed') && <section
      aria-labelledby="real-export-title" hidden={view !== 'embed'}>
      <div className="page-heading"><h1 id="real-export-title">录像导出</h1></div>
      <TaskForm api={connection.api} type="embed" demo={false} allowed />
    </section>}
    {connection && <Investigation api={connection.api} permissions={connection.account.permissions}
      view={view} onOpenTrace={() => navigate('trace')} />}
    {connection && view === 'playback' && <RecordingPlayback api={connection.api} />}
    {connection && view === 'package' && <ExportPackagePlayback api={connection.api} />}
  </main>
  </WorkspaceShell>
}

function Investigation({ api, permissions, view, onOpenTrace }: {
  api: ApiClient; permissions: Permission[]; view: WorkspaceView; onOpenTrace: () => void
}) {
  const [traceTarget, setTraceTarget] = useState({ id: '', sequence: 0 })
  const canTrace = permissions.includes('trace:read')

  function openTrace(id: string) {
    setTraceTarget(({ sequence }) => ({ id, sequence: sequence + 1 }))
    onOpenTrace()
  }

  return <>
    {permissions.includes('watermark:extract') && <section aria-labelledby="real-extract-title" hidden={view !== 'extract'}>
      <div className="page-heading">
        <h1 id="real-extract-title">样本提取</h1>
        <p>上传待查视频，由后端提取溯源候选编号。</p>
      </div>
      <TaskForm api={api} type="extract" demo={false} allowed canTrace={canTrace} onTrace={openTrace} />
    </section>}
    {canTrace && <section aria-labelledby="real-trace-title" hidden={view !== 'trace'}>
      <div className="page-heading">
        <h1 id="real-trace-title">溯源查档</h1>
        <p>输入溯源编号，查询导出或调阅登记。</p>
      </div>
      <TraceLookup key={traceTarget.sequence} api={api} initial={traceTarget.id} demo={false} allowed />
    </section>}
  </>
}
