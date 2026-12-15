import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowRight, Check, CircleAlert, Copy, Download, FileVideo, Fingerprint, FlaskConical,
  LoaderCircle, ScanLine, Search, UploadCloud,
} from 'lucide-react'
import {
  ApiError, hasSupportedVideoExtension, maxUploadBytes, supportedVideoExtensions,
  type ApiClient, type Asset, type Job, type JobInput, type JobType, type Recording,
  type InvestigationReview, type ReviewInterval, type TerminalEvent, type TerminalEventPage, type TraceRecord,
} from './api'
import { fetchDemoVideo } from './demo-video'
import { demoDownloadAt, demoNoWriteTraceId, demoTerminalEvents, demoTraceId, setDemoScenario, type JobEntry, type Scenario } from './mock'

const dateOptions: Intl.DateTimeFormatOptions = {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', dateOptions)
const dateTimeWithSeconds = new Intl.DateTimeFormat('zh-CN', { ...dateOptions, second: '2-digit' })
export const formatDate = (value: string | number) => dateFormat.format(new Date(value))

export function formatRecordingPeriod({ starts_at, ends_at }: Recording) {
  return dateTimeWithSeconds.format(new Date(starts_at)) + ' 至 ' + dateTimeWithSeconds.format(new Date(ends_at))
}
export const jobLabels = { embed: '加水印导出', extract: '样本提取' }
const jobStates = { queued: '排队中', running: '处理中', succeeded: '已完成', failed: '处理失败' }
const decodeLabels = { candidate_found: '发现候选编号', not_detected: '未检出水印', inconclusive: '无法确认' }

function isValidReview(review: InvestigationReview | undefined): review is InvestigationReview {
  return review?.research_only === true
    && Array.isArray(review.additional_trace_ids)
    && review.additional_trace_ids.every(id => typeof id === 'string' && id.length > 0)
    && Array.isArray(review.review_intervals)
    && review.review_intervals.every(interval =>
      typeof interval?.trace_id === 'string' && interval.trace_id.length > 0
      && [interval.first_sample_ms, interval.last_sample_ms, interval.regular_hits, interval.short_hits]
        .every(value => Number.isSafeInteger(value) && value >= 0)
      && interval.first_sample_ms <= interval.last_sample_ms)
}

export function Status({ job, showReview = false }: { job: Job; showReview?: boolean }) {
  const hasDecode = job.status === 'succeeded' && job.type === 'extract'
  const additionalCount = hasDecode && showReview && isValidReview(job.result.review)
    ? job.result.review.additional_trace_ids.length : 0
  return <>
    <span className={['status', hasDecode ? job.result.decode_status : job.status].join(' ')}>
      <i />{hasDecode ? decodeLabels[job.result.decode_status] : jobStates[job.status]}
    </span>
    {additionalCount ? <div className="review-summary">复核新增 {additionalCount} 个候选</div> : null}
  </>
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const Icon = error ? CircleAlert : FlaskConical
  return <div className={error ? 'notice error' : 'notice'} role={error ? 'alert' : undefined}>
    <Icon size={17} /><div>{children}</div>
  </div>
}

function message(error: unknown, showCode = false) {
  if (!(error instanceof ApiError)) return '操作未完成，请重试。'
  return showCode ? error.message + '（' + error.code + '）' : error.message
}

function timeRange(start: number | null, end: number | null) {
  if (start === null && end === null) return '片段位置未知'
  const seconds = (ms: number | null) => ms === null ? '未知' : (ms / 1000).toFixed(2) + ' 秒'
  return seconds(start) + ' – ' + seconds(end)
}

function ReviewResults({ review, onTrace, demo }: {
  review: InvestigationReview
  onTrace?: (id: string) => void
  demo: boolean
}) {
  const groups = new Map<string, ReviewInterval[]>()
  for (const interval of review.review_intervals) {
    const intervals = groups.get(interval.trace_id)
    if (intervals) intervals.push(interval)
    else groups.set(interval.trace_id, [interval])
  }
  const additional = new Set(review.additional_trace_ids)
  for (const id of additional) {
    if (!groups.has(id)) groups.set(id, [])
  }

  return <section className="review-results" aria-label="实验性复核">
    <h3>实验性复核{demo && '（模拟）'}</h3>
    {groups.size === 0 ? <p>复核完成，未发现候选编号。</p> : <>
      <p className="muted">时段取自样本的首末命中采样点，剪辑边界需人工核对。命中次数仅供参考。</p>
      {[...groups].map(([id, intervals]) => <div key={id} className="review-group">
        <div className="review-heading">
          <strong className="mono">{id}</strong>
          <span>{additional.has(id) ? '短窗口新增' : '常规候选'}</span>
          {onTrace && <button className="text-button" onClick={() => onTrace(id)}>查档</button>}
        </div>
        {intervals.map((interval, index) => <div className="review-interval" key={index}>
          <span>{(interval.first_sample_ms / 1000).toFixed(3)}
            {interval.last_sample_ms !== interval.first_sample_ms && ' – ' + (interval.last_sample_ms / 1000).toFixed(3)} 秒</span>
          <span>常规窗口 {interval.regular_hits} 次 · 短窗口 {interval.short_hits} 次</span>
        </div>)}
      </div>)}
    </>}
    {groups.size < 2 && <p className="muted">短片段可能漏检，仍需人工核对是否存在拼接。</p>}
  </section>
}

export function JobResult({ api, job, demo = true, onTrace, canTrace, reviewRequested }: {
  api: ApiClient
  job: Job
  reviewRequested?: boolean
  demo?: boolean
  onTrace?: (id: string) => void
  canTrace?: boolean
}) {
  const [downloading, setDownloading] = useState(false)
  const [downloadIssue, setDownloadIssue] = useState('')
  const [copyMessage, setCopyMessage] = useState('')
  const downloadRequest = useRef<AbortController | null>(null)

  useEffect(() => () => downloadRequest.current?.abort(), [])

  async function copyNumber(id: string, label: string) {
    try {
      await navigator.clipboard.writeText(id)
      setCopyMessage('已复制' + label)
    } catch {
      setCopyMessage('复制失败，请手动选择并复制编号。')
    }
  }

  async function download(id: string) {
    const controller = new AbortController()
    downloadRequest.current = controller
    setDownloading(true)
    setDownloadIssue('')
    try {
      const { blob, filename } = await api.artifact(id, controller.signal)
      if (controller.signal.aborted) return
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (error) {
      if (!controller.signal.aborted) setDownloadIssue(message(error, !demo))
    } finally {
      if (!controller.signal.aborted) setDownloading(false)
      downloadRequest.current = null
    }
  }

  if (job.status === 'failed') return <Notice error>
    {job.error.message}{!demo && '（' + job.error.code + '）'}
  </Notice>
  if (job.status !== 'succeeded') return <div className="progress-block" role="status">
    <Status job={job} />
    <progress aria-label="任务进度" max={100} value={job.progress ?? undefined} />
    {job.progress !== null && <span>{job.progress}%</span>}
  </div>

  if (job.type === 'embed') {
    const result = job.result
    return <section className="result-block">
      <div className="row"><Check className="success-icon" size={22} /><h3>{demo ? '演示成品已就绪' : '带水印成品已就绪'}</h3></div>
      <dl className="record-grid">
        <div><dt>{demo ? '模拟溯源编号' : '溯源编号'}</dt><dd className="trace-value">
          <span className="mono">{result.trace_id}</span>
          <button className="icon-button" type="button" aria-label="复制编号" title="复制编号"
            onClick={() => void copyNumber(result.trace_id, '编号')}><Copy size={16} aria-hidden="true" /></button>
        </dd></div>
        {!demo && <div><dt>成品编号</dt><dd className="trace-value">
          <span className="mono">{result.artifact_id}</span>
          <button className="icon-button" type="button" aria-label="复制成品编号" title="复制成品编号"
            onClick={() => void copyNumber(result.artifact_id, '成品编号')}><Copy size={16} aria-hidden="true" /></button>
        </dd></div>}
        <div><dt>成品到期时间</dt><dd>{formatDate(result.artifact_expires_at)}</dd></div>
      </dl>
      <p className={copyMessage ? 'muted' : 'sr-only'} role="status">{copyMessage}</p>
      <div className="actions">
        <button className="button primary" onClick={() => void download(result.artifact_id)} disabled={downloading}>
          {downloading ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
          {demo ? '下载演示 MP4' : '下载成品 MP4'}
        </button>
        {canTrace && onTrace && <button className="button secondary" onClick={() => onTrace(result.trace_id)}>查看登记<ArrowRight size={16} /></button>}
      </div>
      {downloadIssue && <Notice error>{downloadIssue}</Notice>}
    </section>
  }

  const result = job.result
  const review = isValidReview(result.review) ? result.review : undefined
  const showReview = reviewRequested || result.review !== undefined
  return <section className="result-block">
    {showReview && <h3>常规提取</h3>}
    <Status job={job} />
    {result.decode_status === 'not_detected' && !showReview && <p>当前样本未检出水印，可尝试提交更长或更清晰的片段。</p>}
    {result.decode_status === 'inconclusive' && <p>当前片段不足以确认编号，需要结合其他样本核对。</p>}
    {result.matches.map((match, index) => <div className="match" key={index}>
      <Fingerprint size={22} />
      <div><strong className="mono">{match.trace_id}</strong><small>{timeRange(match.start_ms, match.end_ms)}</small></div>
      {canTrace && onTrace && <button className="button secondary" onClick={() => onTrace(match.trace_id)}>查档<ArrowRight size={16} /></button>}
    </div>)}
    {result.matches.length > 0 && <p className="muted">
      {demo && '候选编号及片段位置来自模拟结果。'}身份与分发记录以查档结果和人工核对为准。
    </p>}
    {review && <ReviewResults review={review} demo={demo} onTrace={canTrace ? onTrace : undefined} />}
    {showReview && !review && <Notice error>
      {result.review == null ? '缺少复核结果' : '复核结果格式异常'}，请核对后端 API 和 Worker 版本。
    </Notice>}
  </section>
}

const scenarioOptions: Record<Scenario, string> = {
  candidate_found: '发现已登记编号',
  unregistered: '发现未登记编号',
  not_detected: '未检出水印',
  inconclusive: '无法确认',
  failed: '处理失败',
}

type Source = { kind: 'file'; file: File } | { kind: 'recording'; recording: Recording }
type Retry = { source: Source; key: string; asset?: Asset; input?: JobInput; location?: string; submittedAt: number }
const requestLabels = {
  upload: '正在上传文件…',
  stage: '正在准备录像…',
  submit: '正在提交任务…',
  status: '正在读取任务状态…',
}
const statusRequestTimeoutMs = 5000
const acceptedFiles = supportedVideoExtensions.map((extension) => '.' + extension).join(',')
const supportedFormats = supportedVideoExtensions.map((extension) => extension.toUpperCase()).join('、')
const uploadLimit = (maxUploadBytes / 1024 ** 2) + ' MiB'
const fileIssues: Record<string, string> = {
  file_too_large: '文件超过 ' + uploadLimit + '，请选择更小的视频或先截取所需片段。',
  unsupported_media: '请选择 ' + supportedFormats + ' 文件，视频编码须为 H.264 或 H.265。',
  media_probe_failed: '无法识别视频流，请确认文件能播放后重新选择。',
}

export function TaskForm({ api, type, demo = true, onJob, onTrace, allowed, canTrace }: {
  api: ApiClient
  type: JobType
  demo?: boolean
  onJob?: (entry: JobEntry) => void
  onTrace?: (id: string) => void
  allowed: boolean
  canTrace?: boolean
}) {
  const [source, setSource] = useState<Source>()
  const file = source?.kind === 'file' ? source.file : undefined
  const [recordings, setRecordings] = useState<Recording[]>()
  const [catalogIssue, setCatalogIssue] = useState('')
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const catalogRequest = useRef<AbortController | null>(null)
  const [visible, setVisible] = useState(false)
  const [reviewRequested, setReviewRequested] = useState(false)
  const [scenario, setScenario] = useState<Scenario>('candidate_found')
  const [dragging, setDragging] = useState(false)
  const [loadingDemo, setLoadingDemo] = useState(false)
  const [requestStage, setRequestStage] = useState<keyof typeof requestLabels>()
  const [issue, setIssue] = useState('')
  const [job, setJob] = useState<Job>()
  const retry = useRef<Retry | null>(null)
  const request = useRef<AbortController | null>(null)
  const read = type === 'extract'
  const busy = requestStage !== undefined
  const locked = loadingDemo || loadingCatalog || busy || !allowed
  const statusInterrupted = Boolean(issue && retry.current?.location)
  const waitingLabel = requestStage && (requestStage === 'status' && job
    ? jobStates[job.status] + '…'
    : requestLabels[requestStage])
  const submitLabel = read ? (demo ? '开始模拟提取' : '开始提取') : (demo ? '生成演示成品' : '开始导出')

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => () => catalogRequest.current?.abort(), [])

  function clearResult() {
    retry.current = null
    setJob(undefined)
    setIssue('')
  }

  function choose(candidate?: File) {
    if (!candidate) return
    clearResult()
    setSource(undefined)
    if (!candidate.size) {
      setIssue('请选择可供处理的非空视频文件。')
      return
    }
    if (candidate.size > maxUploadBytes) {
      setIssue(fileIssues.file_too_large)
      return
    }
    if (!hasSupportedVideoExtension(candidate.name)) {
      setIssue(fileIssues.unsupported_media)
      return
    }
    setSource({ kind: 'file', file: candidate })
  }

  async function loadRecordings() {
    if (locked) return
    const controller = new AbortController()
    catalogRequest.current = controller
    const { signal } = controller
    setCatalogIssue('')
    setLoadingCatalog(true)
    try {
      const catalog = await api.listRecordings(AbortSignal.any([signal, AbortSignal.timeout(5000)]))
      if (signal.aborted) return
      setRecordings(catalog.recordings)
      if (source?.kind === 'recording' && !catalog.recordings.some((item) => item.recording_id === source.recording.recording_id)) {
        setSource(undefined)
        clearResult()
      }
    } catch (error) {
      if (signal.aborted) return
      setCatalogIssue(error instanceof ApiError && error.code === 'local_account_required'
        ? '选择服务端录像需要个人账号。'
        : message(error, true))
    } finally {
      if (!signal.aborted) setLoadingCatalog(false)
      catalogRequest.current = null
    }
  }

  async function useDemo() {
    setLoadingDemo(true)
    setIssue('')
    try {
      const { response, filename } = await fetchDemoVideo()
      choose(new File([await response.blob()], filename, { type: 'video/mp4' }))
    } catch (error) {
      setIssue(error instanceof Error ? error.message : '演示文件暂时无法载入。')
    } finally {
      setLoadingDemo(false)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!source || locked) return
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setIssue('')
    if (!retry.current) setJob(undefined)
    const attempt = retry.current ?? { source, key: crypto.randomUUID(), submittedAt: Date.now() }
    const selected = attempt.source
    retry.current = attempt
    try {
      if (!attempt.asset) {
        if (selected.kind === 'recording') {
          setRequestStage('stage')
          attempt.asset = await api.stageRecordingAsset(selected.recording.recording_id, signal)
        } else {
          setRequestStage('upload')
          attempt.asset = await api.upload(selected.file, read ? 'sample' : 'source', signal)
        }
      }
      if (signal.aborted) return
      if (read && demo) setDemoScenario(attempt.asset.asset_id, scenario)
      attempt.input ??= read
        ? { type: 'extract', asset_id: attempt.asset.asset_id, ...(reviewRequested && { experimental_review: true }) }
        : { type: 'embed', asset_id: attempt.asset.asset_id, visible_watermark: visible }
      if (!attempt.location) {
        setRequestStage('submit')
        attempt.location = (await api.submit(attempt.input, attempt.key, signal)).location
      }
      setRequestStage('status')
      // Poll the same job after an interrupted status request.
      while (!signal.aborted) {
        const statusSignal = demo ? signal
          : AbortSignal.any([signal, AbortSignal.timeout(statusRequestTimeoutMs)])
        const next = await api.job(attempt.location, statusSignal)
        if (signal.aborted) return
        setJob(next)
        onJob?.({ job: next, filename: selected.kind === 'file' ? selected.file.name : selected.recording.camera_id,
          submittedAt: attempt.submittedAt })
        if (next.status === 'failed' || next.status === 'succeeded') break
        await new Promise<void>((resolve) => window.setTimeout(resolve, demo ? 450 : 1000))
      }
      retry.current = null
    } catch (error) {
      if (signal.aborted) return
      const fileIssue = selected.kind === 'file' && error instanceof ApiError && !attempt.asset
        && Object.hasOwn(fileIssues, error.code) ? fileIssues[error.code] : undefined
      if (fileIssue) {
        setSource(undefined)
        retry.current = null
        setIssue(fileIssue)
        return
      }
      if (selected.kind === 'recording' && error instanceof ApiError
        && ['recording_not_found', 'asset_not_found'].includes(error.code)) {
        clearResult()
        setSource(undefined)
        setIssue('录像或暂存素材已不可用，请重新选择录像。')
        return
      }
      if (error instanceof ApiError && [401, 403, 404, 409, 413, 415, 422].includes(error.status)) retry.current = null
      const readTimedOut = error instanceof DOMException && error.name === 'TimeoutError'
      if (selected.kind === 'recording' && !attempt.asset && readTimedOut) {
        setIssue('准备录像超时。可以手动重试。')
        return
      }
      setIssue(retry.current?.location
        ? (readTimedOut ? '查询任务状态超时。' : '未能读取最新任务状态。')
        : message(error, !demo))
    } finally {
      if (!signal.aborted) setRequestStage(undefined)
      request.current = null
    }
  }

  return <div className="panel workspace-grid">
    <section className="workflow">
      <div className="panel-title"><h2>{read ? '上传待查视频' : '源录像'}</h2></div>
      <form onSubmit={(event) => void submit(event)}>
        <label className={'dropzone' + (file ? ' filled' : '') + (dragging ? ' dragging' : '') + (locked ? ' locked' : '')}
          onDragOver={(event) => { event.preventDefault(); if (!locked) setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); if (!locked) choose(event.dataTransfer.files[0]) }}>
          <input type="file" accept={acceptedFiles} disabled={locked} aria-label={read ? '选择待查视频' : '选择录像'}
            onChange={(event) => { choose(event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
          {file ? <>
            <FileVideo size={20} aria-hidden="true" />
            <span className="file-info"><strong>{file.name}</strong>
              <small>{file.size >= 1_000_000
                ? (file.size / 1_000_000).toFixed(1) + ' MB'
                : (file.size / 1_000).toFixed(1) + ' KB'}</small>
            </span>
            <span className="replace-file">更换文件</span>
          </> : <>
            <UploadCloud size={20} aria-hidden="true" />
            <span className="file-info"><strong>点击选择文件，或拖放视频到此处</strong>
              <small>{supportedFormats} / 最大 {uploadLimit}</small>
            </span>
          </>}
        </label>
        {file && <div className="file-tools">
          <small>{supportedFormats} / 最大 {uploadLimit}</small>
          <button type="button" className="text-button" disabled={locked}
            onClick={() => { setSource(undefined); clearResult() }}>移除文件</button>
        </div>}
        {!demo && !read && <>
          <button type="button" className="text-button demo-select" disabled={locked}
            onClick={() => void loadRecordings()}>
            {loadingCatalog ? '正在读取录像目录…' : '选择服务端录像'}
          </button>
          {catalogIssue && <Notice error>{catalogIssue}</Notice>}
          {recordings?.length === 0 && <p className="muted" role="status">当前没有已授权的录像。</p>}
          {recordings && recordings.length > 0 && <div className="recording-select">
            <label htmlFor="server-recording">服务端录像</label>
            <select id="server-recording" disabled={locked} value={source?.kind === 'recording' ? source.recording.recording_id : ''}
              onChange={(event) => {
                const recording = recordings.find((item) => item.recording_id === event.target.value)
                if (recording) setSource({ kind: 'recording', recording })
                else setSource(undefined)
                clearResult()
              }}>
              <option value="" disabled>请选择机位与时段</option>
              {recordings.map((item) => <option key={item.recording_id} value={item.recording_id}>
                {item.camera_id} · {formatRecordingPeriod(item)}
              </option>)}
            </select>
          </div>}
        </>}
        {demo && !file && <button type="button" className="text-button demo-select" disabled={locked} onClick={() => void useDemo()}>
          {loadingDemo ? '载入中…' : '使用演示录像'} <ArrowRight size={16} />
        </button>}
        {read && demo && <label className="form-option"><span>模拟提取结果</span>
          <select disabled={locked} value={scenario} onChange={(event) => {
            setScenario(event.target.value as Scenario); clearResult()
          }}>{Object.entries(scenarioOptions).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select>
        </label>}
        {read ? <label className="form-option switch-option">
          <strong>实验性复核</strong>
          <input type="checkbox" role="switch" className="switch" checked={reviewRequested} disabled={locked}
            onChange={(event) => { setReviewRequested(event.target.checked); clearResult() }} />
        </label> : <label className="form-option switch-option">
          <strong>叠加显性水印</strong>
          <input type="checkbox" role="switch" className="switch" checked={visible} disabled={locked}
            onChange={(event) => { setVisible(event.target.checked); clearResult() }} />
        </label>}
        {!allowed && <Notice error>当前账号没有此操作权限。</Notice>}
        {issue && !statusInterrupted && <Notice error>{issue}</Notice>}
        <div className="actions">
          <button className={'button ' + (!read && job?.status === 'succeeded' ? 'secondary' : 'primary')}
            type="submit" disabled={!source || locked}>
            {busy ? <LoaderCircle size={17} className="spin" /> : read && <ScanLine size={17} />}
            {waitingLabel ?? (statusInterrupted ? '继续查询' : issue && retry.current ? '重试请求' : submitLabel)}
          </button>
        </div>
      </form>
    </section>
    <section className="job-output">
      <div className="panel-title"><h2>{read ? '提取结果' : '导出成品'}</h2></div>
      {statusInterrupted && <Notice error>
        {issue}{job ? '以下是上次查询的状态。' : '任务已受理。'}可以继续查询。
      </Notice>}
      {job ? <JobResult key={job.job_id} api={api} job={job} demo={demo} onTrace={onTrace} canTrace={canTrace}
        reviewRequested={read && reviewRequested} />
        : !statusInterrupted && <p className="empty" role="status">{waitingLabel ?? (read
          ? '提交样本后显示候选编号。' : '导出完成后显示溯源编号和下载入口。')}</p>}
      {!demo && job && <p className="muted job-reference">任务编号 <span className="mono">{job.job_id}</span></p>}
    </section>
  </div>
}

const terminalOutcomeLabels: Record<TerminalEvent['outcome'], string> = {
  succeeded: '写入成功', failed: '写入失败', blocked: '策略阻止',
}
const terminalReadbackLabels: Record<TerminalEvent['readback'], string> = {
  not_checked: '未校验', matched: '与原成品一致', mismatched: '与原成品不一致', read_failed: '回读失败',
}
const terminalFailureLabels: Record<NonNullable<TerminalEvent['failure_code']>, string> = {
  device_unavailable: '设备不可用',
  target_exists: '目标文件已存在',
  create_failed: '无法创建目标文件',
  write_failed: '无法写入目标文件',
  flush_failed: '无法将数据刷入磁盘',
  close_failed: '无法关闭目标文件',
  io_error: '设备读写异常',
  policy_denied: '终端策略禁止写入',
}

function TerminalEventList({ items }: { items: TerminalEvent[] }) {
  if (!items.length) return <p className="muted">暂无终端写盘记录。</p>
  return items.map((event) => <dl className="record-grid" key={event.terminal_id + ':' + event.event_id}>
    <div><dt>写入结果</dt><dd><span className={'status ' + (event.outcome === 'blocked' ? 'failed' : event.outcome)}>
      {terminalOutcomeLabels[event.outcome]}
    </span></dd></div>
    <div><dt>来源</dt><dd>{event.source === 'simulation' ? '模拟' : '登记终端'}</dd></div>
    <div><dt>回读校验</dt><dd>{terminalReadbackLabels[event.readback]}</dd></div>
    <div><dt>终端记录时间</dt><dd>{dateTimeWithSeconds.format(new Date(event.occurred_at))}</dd></div>
    <div><dt>服务端接收时间</dt><dd>{dateTimeWithSeconds.format(new Date(event.received_at))}</dd></div>
    <div><dt>操作账号</dt><dd className="mono">{event.actor_account_id}</dd></div>
    <div><dt>终端编号</dt><dd className="mono">{event.terminal_id}</dd></div>
    {event.device_label && <div><dt>设备代号</dt><dd>{event.device_label}</dd></div>}
    {event.failure_code && <div><dt>原因</dt><dd>{terminalFailureLabels[event.failure_code]}</dd></div>}
  </dl>)
}

function TerminalAudit({ api, traceId }: { api: ApiClient; traceId: string }) {
  const [query, setQuery] = useState<{ cursor: string | null }>({ cursor: null })
  const [page, setPage] = useState<TerminalEventPage>()
  const [issue, setIssue] = useState<{ text: string; retry: boolean }>()
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    const { cursor } = query
    void api.listTerminalEvents(traceId, cursor, controller.signal).then((next) => {
      if (controller.signal.aborted) return
      setPage((previous) => cursor !== null && previous
        ? { ...next, items: [...previous.items, ...next.items] }
        : next)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.status === 403) {
        setPage(undefined)
        setIssue({
          text: error.code === 'local_account_required' ? '请使用个人调查账号查询写盘记录。' : '当前账号无权查询写盘记录。',
          retry: false,
        })
      } else {
        setIssue({ text: message(error, true), retry: true })
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [api, traceId, query])

  function load(cursor: string | null) {
    setIssue(undefined)
    setLoading(true)
    setQuery({ cursor })
  }

  return <section className="terminal-audit" aria-labelledby="terminal-audit-title">
    <h3 id="terminal-audit-title">终端写盘记录</h3>
    {page && <TerminalEventList items={page.items} />}
    {loading && <p className="muted" role="status">正在查询写盘记录…</p>}
    {issue && <Notice error>{issue.text}</Notice>}
    {!loading && issue?.retry && <button className="button secondary" type="button" onClick={() => load(null)}>
      重新查询写盘记录
    </button>}
    {!loading && !issue && page?.next_cursor != null && <button className="button secondary" type="button"
      onClick={() => load(page.next_cursor)}>加载更多写盘记录</button>}
  </section>
}

export function TraceLookup({ api, initial, allowed, demo = true }: {
  api: ApiClient
  initial: string
  allowed: boolean
  demo?: boolean
}) {
  const [value, setValue] = useState(initial)
  const [record, setRecord] = useState<TraceRecord>()
  const isPlayback = record !== undefined && 'record_type' in record
  const demoAudit = demo && record?.trace_id === demoTraceId ? demoTerminalEvents : undefined
  const [issue, setIssue] = useState('')
  const [loading, setLoading] = useState(false)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [])

  function fillNumber(id: string) {
    setValue(id)
    setIssue('')
    setRecord(undefined)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!value.trim() || loading || !allowed) return
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    setRecord(undefined)
    setIssue('')
    setLoading(true)
    try {
      const next = await api.trace(value.trim(), signal)
      if (!signal.aborted) setRecord(next)
    } catch (error) {
      if (!signal.aborted) setIssue(message(error, !demo))
    } finally {
      if (!signal.aborted) setLoading(false)
      request.current = null
    }
  }

  return <section className="panel trace-panel lookup-panel">
    <div className="panel-title"><h2>查询登记记录</h2></div>
    <form onSubmit={(event) => void submit(event)}>
      <label htmlFor="trace-input">溯源编号</label>
      <div className="search-row">
        <input id="trace-input" value={value} disabled={loading || !allowed} placeholder="输入完整编号"
          onChange={(event) => fillNumber(event.target.value)} />
        <button className="button primary" type="submit" disabled={!value.trim() || loading || !allowed}>
          {loading ? <LoaderCircle className="spin" size={17} /> : <Search size={17} />} 查询
        </button>
      </div>
      {demo && <div className="actions">
        <button className="text-button demo-select" type="button" disabled={loading || !allowed}
          onClick={() => fillNumber(demoTraceId)}>填入演示编号</button>
        <button className="text-button demo-select" type="button" disabled={loading || !allowed}
          onClick={() => fillNumber(demoNoWriteTraceId)}>填入无写盘记录编号</button>
      </div>}
    </form>
    {!allowed && <Notice error>当前账号没有溯源查档权限。</Notice>}
    {issue && <Notice error>{issue}</Notice>}
    {record && <section className="record" aria-live="polite">
      <div className="row"><Check className="success-icon" size={22} />
        <h3>{isPlayback ? '已找到调阅登记记录' : demo ? '已找到模拟登记记录' : '已找到登记记录'}</h3>
      </div>
      <dl className="record-grid">
        <div><dt>溯源编号</dt><dd className="mono">{record.trace_id}</dd></div>
        {isPlayback ? <>
          <div><dt>调阅会话编号</dt><dd className="mono">{record.session_id}</dd></div>
          <div><dt>申请调阅账号</dt><dd>{record.account_id}</dd></div>
          <div><dt>会话创建时间</dt><dd>{formatDate(record.session_created_at)}</dd></div>
        </> : <>
          <div><dt>素材编号</dt><dd className="mono">{record.asset_id}</dd></div>
          <div><dt>申请账号</dt><dd>{record.requested_by.account_id}</dd></div>
          <div><dt>申请时权限</dt><dd className="mono">{record.requested_by.permissions_at_request.join('、') || '无'}</dd></div>
        </>}
        <div><dt>编号签发时间</dt><dd>{formatDate(record.issued_at)}</dd></div>
        {isPlayback
          ? <div><dt>播放副本就绪时间</dt><dd>{formatDate(record.playback_ready_at)}</dd></div>
          : <div><dt>成品就绪时间</dt><dd>{formatDate(record.artifact_ready_at)}</dd></div>}
        {demoAudit && <div><dt>服务端下载响应时间（模拟）</dt>
          <dd>{dateTimeWithSeconds.format(new Date(demoDownloadAt))}</dd>
        </div>}
        {record.recording_source && <>
          <div><dt>来源机位</dt><dd>{record.recording_source.camera_id}</dd></div>
          <div><dt>录像时段</dt><dd>{formatRecordingPeriod(record.recording_source)}</dd></div>
        </>}
      </dl>
      {demo && !isPlayback && <section className="terminal-audit" aria-labelledby="demo-write-audit-title">
        <h3 id="demo-write-audit-title">终端写盘记录（模拟）</h3>
        <TerminalEventList items={demoAudit?.items ?? []} />
      </section>}
      {!demo && !isPlayback && allowed && <TerminalAudit key={record.trace_id} api={api} traceId={record.trace_id} />}
      <Notice>{isPlayback
        ? '查档显示调阅申请与播放副本的生成记录。实际媒体访问时间需结合审计核对。'
        : '查档显示该副本的生成记录。实际写盘或外发时间需结合终端审计核对。'}</Notice>
    </section>}
  </section>
}
