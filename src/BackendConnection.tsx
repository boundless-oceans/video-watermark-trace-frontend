import { useRef, useState, type FormEvent } from 'react'
import { ApiError, createHttpApi, type Account, type ApiClient, type Permission } from './api'
import { Notice, TaskForm, TraceLookup } from './views'

const permissionLabels: Record<Permission, string> = {
  'watermark:embed': '录像导出',
  'watermark:extract': '样本提取',
  'trace:read': '溯源查档',
}

export function BackendConnection() {
  const [token, setToken] = useState('')
  const [connection, setConnection] = useState<{ api: ApiClient; account: Account }>()
  const [accountError, setAccountError] = useState('')
  const [checkingAccount, setCheckingAccount] = useState(false)
  const [health, setHealth] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle')
  const account = connection?.account

  async function checkHealth() {
    setHealth('checking')
    try {
      const result = await createHttpApi().health(AbortSignal.timeout(5000))
      setHealth(result.status === 'ok' ? 'online' : 'offline')
    } catch {
      setHealth('offline')
    }
  }

  function changeToken(value: string) {
    setToken(value)
    setConnection(undefined)
    setAccountError('')
  }

  async function checkAccount(event: FormEvent) {
    event.preventDefault()
    const credential = token.trim()
    if (!credential || checkingAccount) return
    setCheckingAccount(true)
    setConnection(undefined)
    setAccountError('')
    try {
      const api = createHttpApi(credential)
      setConnection({ api, account: await api.me(AbortSignal.timeout(5000)) })
    } catch (error) {
      setAccountError(error instanceof ApiError && error.status === 401
        ? '凭证无效，请重新粘贴后端的测试凭证。'
        : '无法读取账号，请先检查后端连接，再重试。')
    } finally {
      setCheckingAccount(false)
    }
  }

  return <main>
    <div className="page-heading">
      <h1>连接真实后端</h1>
      <p>检查 API 是否可达，并确认测试账号的操作权限。</p>
    </div>
    <div className="workspace-grid">
      <section className="panel">
        <div className="panel-title"><h2>服务连接</h2></div>
        <div className="result-block">
          <button className="button primary" disabled={health === 'checking'} onClick={() => void checkHealth()}>
            {health === 'checking' ? '检查中…' : '检查后端连接'}
          </button>
          {health === 'online' && <p role="status">后端服务可达</p>}
          {health === 'offline' && <Notice error>无法连接后端，请确认 FastAPI 已在本机 8000 端口启动。</Notice>}
        </div>
      </section>
      <section className="panel trace-panel">
        <div className="panel-title"><h2>测试账号</h2></div>
        <form onSubmit={(event) => void checkAccount(event)}>
          <label htmlFor="backend-token">测试 Bearer 凭证</label>
          <div className="search-row">
            <input id="backend-token" type="password" autoComplete="off" value={token}
              disabled={checkingAccount} onChange={(event) => changeToken(event.target.value)} />
            <button className="button primary" type="submit" disabled={checkingAccount || !token.trim()}>
              {checkingAccount ? '验证中…' : '验证账号'}
            </button>
          </div>
          <p className="muted">凭证只保留在当前页面，切回模拟模式或刷新即清除。</p>
          {token && <div className="actions"><button className="text-button" type="button"
            disabled={checkingAccount} onClick={() => changeToken('')}>清除凭证</button></div>}
        </form>
        {accountError && <Notice error>{accountError}</Notice>}
        {account && <div className="record" role="status">
          <dl className="record-grid">
            <div><dt>账号</dt><dd>{account.account_id}</dd></div>
            <div><dt>可用操作</dt><dd>{account.permissions.map((permission) => permissionLabels[permission]).join('、') || '无'}</dd></div>
          </dl>
        </div>}
      </section>
    </div>
    {connection?.account.permissions.includes('watermark:embed') && <section aria-labelledby="real-export-title">
      <div className="page-heading workflow-heading">
        <h2 id="real-export-title">录像导出</h2>
        <p>所选录像将上传到本机后端，由 Worker 加水印并生成供下载的副本。</p>
      </div>
      <TaskForm api={connection.api} type="embed" demo={false} allowed />
    </section>}
    {connection && <Investigation api={connection.api} permissions={connection.account.permissions} />}
  </main>
}

function Investigation({ api, permissions }: { api: ApiClient; permissions: Permission[] }) {
  const [traceTarget, setTraceTarget] = useState({ id: '', sequence: 0 })
  const traceSection = useRef<HTMLElement>(null)
  const canTrace = permissions.includes('trace:read')

  function openTrace(id: string) {
    setTraceTarget(({ sequence }) => ({ id, sequence: sequence + 1 }))
    traceSection.current?.scrollIntoView({ block: 'start' })
  }

  return <>
    {permissions.includes('watermark:extract') && <section aria-labelledby="real-extract-title">
      <div className="page-heading workflow-heading">
        <h2 id="real-extract-title">样本提取</h2>
        <p>上传待查视频，由后端提取溯源候选编号。</p>
      </div>
      <TaskForm api={api} type="extract" demo={false} allowed canTrace={canTrace} onTrace={openTrace} />
    </section>}
    {canTrace && <section ref={traceSection} aria-labelledby="real-trace-title">
      <div className="page-heading workflow-heading">
        <h2 id="real-trace-title">溯源查档</h2>
        <p>输入溯源编号，查询对应的分发登记。</p>
      </div>
      <TraceLookup key={traceTarget.sequence} api={api} initial={traceTarget.id} demo={false} allowed />
    </section>}
  </>
}
