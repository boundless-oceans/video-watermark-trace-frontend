import { useEffect, useRef, useState } from 'react'
import { ApiError, type ApiClient, type PlaybackState, type Recording } from './api'
import { formatRecordingPeriod, Notice } from './views'

const requestTimeout = (signal: AbortSignal, ms = 5000) => AbortSignal.any([signal, AbortSignal.timeout(ms)])
const playbackCheckIntervalMs = 5000
const playbackUnavailable = '调阅会话不可用，可能已到期或已撤销授权。'

function playbackMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === 'local_account_required') return '调阅历史录像需要个人账号。'
    if (error.code === 'playback_not_found') return playbackUnavailable
    return error.message
  }
  return '暂时无法完成调阅请求，请重试。'
}

export function RecordingPlayback({ api }: { api: ApiClient }) {
  const [revision, setRevision] = useState(0)
  const [recordings, setRecordings] = useState<Recording[]>()
  const [catalogIssue, setCatalogIssue] = useState('')
  const [selected, setSelected] = useState('')
  const [session, setSession] = useState<PlaybackState>()
  const [mediaUrl, setMediaUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const request = useRef<AbortController | null>(null)
  const player = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void api.listPlaybackRecordings(requestTimeout(signal)).then(({ recordings }) => {
      if (signal.aborted) return
      setRecordings(recordings)
    }).catch((error) => {
      if (!signal.aborted) setCatalogIssue(playbackMessage(error))
    })
    return () => controller.abort()
  }, [api, revision])
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (!mediaUrl) return
    const video = player.current
    return () => {
      video?.pause()
      URL.revokeObjectURL(mediaUrl)
    }
  }, [mediaUrl])
  const sessionId = session?.session_id
  const expiry = session?.expires_at
  useEffect(() => {
    if (!mediaUrl || !sessionId || !expiry) return
    const controller = new AbortController()
    const { signal } = controller
    let checkTimer: number | undefined

    function stop(message = playbackUnavailable) {
      controller.abort()
      player.current?.pause()
      setMediaUrl('')
      setSession(undefined)
      setIssue(message)
    }

    async function checkAccess(id: string) {
      try {
        const current = await api.getPlaybackState(id, requestTimeout(signal))
        if (signal.aborted) return
        if (current.status !== 'succeeded' || !(Date.parse(current.expires_at) > Date.now())) {
          stop()
          return
        }
        checkTimer = window.setTimeout(() => void checkAccess(id), playbackCheckIntervalMs)
      } catch (error) {
        if (signal.aborted) return
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status)
        stop(denied ? playbackUnavailable : '无法确认调阅权限，已停止播放。请重新申请调阅。')
      }
    }

    const expiryTimer = window.setTimeout(() => stop(), Math.max(0, Date.parse(expiry) - Date.now()))
    checkTimer = window.setTimeout(() => void checkAccess(sessionId), playbackCheckIntervalMs)
    return () => {
      controller.abort()
      window.clearTimeout(checkTimer)
      window.clearTimeout(expiryTimer)
    }
  }, [api, mediaUrl, sessionId, expiry])

  function selectRecording(id: string) {
    setSelected(id)
    setSession(undefined)
    setMediaUrl('')
    setIssue('')
  }

  function refreshCatalog() {
    selectRecording('')
    setCatalogIssue('')
    setRecordings(undefined)
    setRevision((current) => current + 1)
  }

  async function prepare(existing?: PlaybackState) {
    if (!selected || request.current) return
    const controller = new AbortController()
    const { signal } = controller
    request.current = controller
    setBusy(true)
    setIssue('')
    setMediaUrl('')
    let current = existing
    setSession(existing)
    try {
      current ??= await api.startPlayback(selected, requestTimeout(signal, 15_000))
      while (!signal.aborted) {
        setSession(current)
        if (current.status === 'failed') {
          setIssue('播放副本准备失败。' + (current.error_code ? '（' + current.error_code + '）' : ''))
          return
        }
        if (Date.parse(current.expires_at) <= Date.now()) {
          setSession(undefined)
          setIssue(playbackUnavailable)
          return
        }
        if (current.status === 'succeeded') {
          const blob = await api.getPlaybackMedia(current.session_id, requestTimeout(signal, 60_000))
          if (signal.aborted) return
          if (Date.parse(current.expires_at) <= Date.now()) {
            setSession(undefined)
            setIssue(playbackUnavailable)
            return
          }
          setMediaUrl(URL.createObjectURL(blob))
          return
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 1000))
        if (signal.aborted) return
        current = await api.getPlaybackState(current.session_id, requestTimeout(signal))
      }
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setSession(undefined)
      setIssue(!current && (!(error instanceof ApiError) || error.status >= 500)
        ? '调阅申请结果未确认。如需继续，请重新申请。'
        : playbackMessage(error))
    } finally {
      if (!signal.aborted) setBusy(false)
      request.current = null
    }
  }

  const loadingCatalog = !recordings && !catalogIssue
  const resume = Boolean(issue && session && session.status !== 'failed')
  const status = session?.status === 'running' ? '正在准备播放副本…'
    : session?.status === 'queued' ? '等待处理…'
      : session?.status === 'succeeded' ? '正在读取播放副本…' : '正在申请调阅…'

  return <section aria-labelledby="real-playback-title">
    <div className="page-heading"><h1 id="real-playback-title">历史录像调阅</h1></div>
    <div className="panel workspace-grid">
      <section className="workflow">
        <div className="panel-title"><h2>选择录像</h2></div>
        <form onSubmit={(event) => { event.preventDefault(); void prepare(resume ? session : undefined) }}>
          {loadingCatalog && <p role="status">正在读取录像目录…</p>}
          {catalogIssue && <Notice error>{catalogIssue}</Notice>}
          {recordings?.length === 0 && <p className="muted" role="status">当前没有已授权调阅的录像。</p>}
          {recordings && recordings.length > 0 && <div className="recording-select">
            <label htmlFor="playback-recording">调阅录像</label>
            <select id="playback-recording" value={selected} disabled={busy}
              onChange={(event) => selectRecording(event.target.value)}>
              <option value="">请选择机位与时段</option>
              {recordings.map((item) => <option key={item.recording_id} value={item.recording_id}>
                {item.camera_id} · {formatRecordingPeriod(item)}
              </option>)}
            </select>
          </div>}
          <div className="actions">
            <button type="submit" className="button primary" disabled={!selected || busy || Boolean(mediaUrl)}>
              {resume ? '继续查询' : '申请调阅'}
            </button>
            <button type="button" className="button secondary" disabled={busy || loadingCatalog} onClick={refreshCatalog}>
              刷新录像目录
            </button>
          </div>
        </form>
      </section>
      <section className="job-output">
        <div className="panel-title"><h2>播放</h2></div>
        {busy && <p className="empty" role="status">{status}</p>}
        {issue && <Notice error>{issue}</Notice>}
        {mediaUrl && <video ref={player} className="recording-player" controls playsInline src={mediaUrl} aria-label="历史录像播放器"
          onError={() => { setMediaUrl(''); setIssue('浏览器无法播放该副本，请重试。') }} />}
        {!busy && !issue && !mediaUrl && <p className="empty">选择录像并申请调阅后，播放副本会显示在这里。</p>}
      </section>
    </div>
  </section>
}
