import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, type ApiClient } from './api'
import { formatDate, Notice } from './views'

const packageIdPattern = /^[0-9a-f]{32}$/
const checkIntervalMs = 5000
const maxTimerMs = 2_147_483_647
const expiredMessage = '外发包已到期。'
const unavailableMessage = '外发包已不可播放，请向发放人核对包编号和接收授权。'
const withTimeout = (signal: AbortSignal, ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)])

type Playback = { packageId: string; blob: Blob; expiresAt: number }

function packageMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'local_account_required') return '请使用获准接收外发包的个人账号。'
    if (error.status === 404 || error.status === 403) return unavailableMessage
    if (error.code === 'package_decryption_failed') return '封包密码错误或包校验失败，请核对后重试。'
    if (error.code === 'package_server_key_unavailable') return '外发包服务密钥暂不可用，请联系管理员。'
  }
  return '暂时无法打开外发包，请稍后重试。'
}

export function ExportPackagePlayback({ api }: { api: ApiClient }) {
  const [packageId, setPackageId] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [issue, setIssue] = useState('')
  const [playback, setPlayback] = useState<Playback>()
  const request = useRef<AbortController | null>(null)
  const player = useRef<HTMLVideoElement>(null)
  const validId = packageIdPattern.test(packageId.trim())

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    const video = player.current
    if (!playback || !video) return
    const { packageId, blob, expiresAt } = playback
    const url = URL.createObjectURL(blob)
    video.src = url
    const controller = new AbortController()
    const { signal } = controller
    let pollTimer: number
    let expiryTimer: number

    function stop(message: string) {
      controller.abort()
      video?.pause()
      setPlayback(undefined)
      setIssue(message)
    }

    function scheduleExpiry() {
      const remaining = expiresAt - Date.now()
      if (remaining <= 0) stop(expiredMessage)
      else expiryTimer = window.setTimeout(scheduleExpiry, Math.min(remaining, maxTimerMs))
    }

    async function checkAccess() {
      try {
        const status = await api.getPackageViewStatus(packageId, withTimeout(signal, checkIntervalMs))
        if (signal.aborted) return
        if (!(Date.parse(status.expires_at) > Date.now())) {
          stop(expiredMessage)
          return
        }
        pollTimer = window.setTimeout(checkAccess, checkIntervalMs)
      } catch (error) {
        if (signal.aborted) return
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status)
        stop(denied ? unavailableMessage : '无法确认播放资格，已停止播放。请重新打开外发包。')
      }
    }

    scheduleExpiry()
    if (!signal.aborted) pollTimer = window.setTimeout(checkAccess, checkIntervalMs)
    return () => {
      controller.abort()
      window.clearTimeout(pollTimer)
      window.clearTimeout(expiryTimer)
      video.pause()
      URL.revokeObjectURL(url)
    }
  }, [api, playback])

  async function openPackage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!validId || !password || request.current) return
    const id = packageId.trim()
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setPlayback(undefined)
    setIssue('')
    setLoading(true)
    setPassword('')
    try {
      const status = await api.getPackageViewStatus(id, withTimeout(signal, checkIntervalMs))
      if (signal.aborted) return
      const expiresAt = Date.parse(status.expires_at)
      if (!(expiresAt > Date.now())) {
        setIssue(expiredMessage)
        return
      }
      const blob = await api.readPackageMedia(id, password, withTimeout(signal, 60_000))
      if (signal.aborted) return
      if (expiresAt <= Date.now()) {
        setIssue(expiredMessage)
        return
      }
      setPlayback({ packageId: id, blob, expiresAt })
    } catch (error) {
      if (!signal.aborted) setIssue(packageMessage(error))
    } finally {
      request.current = null
      if (!signal.aborted) setLoading(false)
    }
  }

  return <section aria-labelledby="export-package-title">
    <div className="page-heading"><h1 id="export-package-title">在线外发包</h1></div>
    <div className="panel workspace-grid">
      <section className="workflow">
        <div className="panel-title"><h2>接收外发包</h2></div>
        <form onSubmit={(event) => void openPackage(event)}>
          <div className="recording-select">
            <label htmlFor="export-package-id">包编号</label>
            <input className="package-input" id="export-package-id" value={packageId} disabled={loading}
              aria-describedby="export-package-id-hint" autoComplete="off" spellCheck={false}
              onChange={(event) => { setPackageId(event.target.value); setPlayback(undefined); setIssue('') }} />
            <small id="export-package-id-hint" className="muted">32 位小写十六进制编号</small>
          </div>
          <div className="recording-select">
            <label htmlFor="export-package-password">封包密码</label>
            <input className="package-input" id="export-package-password" type="password"
              autoComplete="off" value={password} disabled={loading} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <div className="actions"><button className="button primary" type="submit"
            disabled={loading || !validId || !password}>{loading ? '正在读取…' : '打开外发包'}</button></div>
        </form>
      </section>
      <section className="job-output">
        <div className="panel-title"><h2>播放</h2></div>
        {loading && <p className="empty" role="status">正在核对资格并读取视频…</p>}
        {issue && <Notice error>{issue}</Notice>}
        {playback && <div className="result-block">
          <video className="recording-player" ref={player} controls playsInline aria-label="外发包播放器"
            onError={() => { setPlayback(undefined); setIssue('浏览器无法播放该视频，请重新打开外发包。') }} />
          <p className="muted">播放截止时间 {formatDate(playback.expiresAt)}</p>
        </div>}
        {!loading && !issue && !playback && <p className="empty">输入发放人提供的包编号和密码后打开视频。</p>}
      </section>
    </div>
  </section>
}
