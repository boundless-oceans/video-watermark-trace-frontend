import {
  createApi, hasSupportedVideoExtension, maxUploadBytes, type Account, type Asset,
  type EmbedResult, type Fetcher, type InvestigationReview, type Job, type JobInput,
  type Permission, type TerminalEventPage, type TraceRecord,
} from './api'
import { fetchDemoVideo } from './demo-video'

export type Scenario = 'candidate_found' | 'not_detected' | 'inconclusive' | 'failed' | 'unregistered'
export type JobEntry = { job: Job; filename: string; submittedAt: number }

const account: Account = {
  account_id: 'demo-operator',
  permissions: ['watermark:embed', 'watermark:extract', 'trace:read'],
}
const demoTokens = {
  operator: 'mock-operator',
  exporter: 'mock-exporter',
  investigator: 'mock-investigator',
}
export type DemoRole = keyof typeof demoTokens
const mockAccounts = new Map<string, Account>([
  [demoTokens.operator, account],
  [demoTokens.exporter, { account_id: 'dev-exporter', permissions: ['watermark:embed'] }],
  [demoTokens.investigator, { account_id: 'dev-investigator', permissions: ['watermark:extract', 'trace:read'] }],
])
export const demoTraceId = 'trace_demo_7f2b96'
export const demoNoWriteTraceId = 'trace_demo_no_write'
const now = Date.now()
const ttl = 24 * 60 * 60 * 1000
const timestamp = (time: number) => new Date(time).toISOString()
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const demoEmbed: EmbedResult = {
  artifact_id: 'artifact_demo',
  artifact_expires_at: timestamp(now + ttl),
  trace_id: demoTraceId,
}

export const demoDownloadAt = timestamp(now - 7 * 60_000)
const demoTerminal = {
  artifact_id: demoEmbed.artifact_id,
  trace_id: demoEmbed.trace_id,
  actor_account_id: account.account_id,
  terminal_id: 'd1100000000000000000000000000001',
  device_label: '演示 U 盘 01',
  source: 'simulation',
} as const

export const demoTerminalEvents: TerminalEventPage = {
  items: [
    { ...demoTerminal, event_id: 'c2833194-7394-478f-a51d-465717cca503', outcome: 'succeeded', readback: 'matched',
      occurred_at: timestamp(now - 5 * 60_000), received_at: timestamp(now - 5 * 60_000 + 1000) },
    { ...demoTerminal, event_id: 'cb1dd4f3-18c3-4234-9189-5543da4fe614', outcome: 'failed', readback: 'not_checked',
      failure_code: 'write_failed', occurred_at: timestamp(now - 6 * 60_000),
      received_at: timestamp(now - 6 * 60_000 + 1000) },
    { ...demoTerminal, event_id: '29d72b44-96a4-4a1b-84d5-0dfa4de06f21', outcome: 'blocked', readback: 'not_checked',
      failure_code: 'policy_denied', occurred_at: timestamp(now - 6 * 60_000 - 30_000),
      received_at: timestamp(now - 6 * 60_000 - 29_000) },
  ],
  next_cursor: null,
}

export const demoEntries: JobEntry[] = [
  { job: { job_id: 'job_demo_3', type: 'embed', status: 'succeeded', progress: 100, result: demoEmbed, error: null },
    filename: '仓库装卸区_午间巡检.mp4', submittedAt: now - 9 * 60_000 },
  { job: { job_id: 'job_demo_2', type: 'extract', status: 'succeeded', progress: 100,
    result: { decode_status: 'candidate_found', matches: [{ trace_id: demoTraceId, start_ms: 400, end_ms: 2900 }] }, error: null },
    filename: '转发片段_装卸区.mp4', submittedAt: now - 32 * 60_000 },
  { job: { job_id: 'job_demo_1', type: 'extract', status: 'succeeded', progress: 100,
    result: { decode_status: 'not_detected', matches: [] }, error: null },
    filename: '停车区_待核查片段.mp4', submittedAt: now - 67 * 60_000 },
]

const assets = new Map<string, { value: Asset; owner: string }>()
const scenarios = new Map<string, Scenario>()
const jobs = new Map<string, { input: JobInput; started: number; value: Job; owner: Account }>()
const submissions = new Map<string, { input: string; id: string }>()
const artifacts = new Map<string, { value: EmbedResult; owner: string }>()
const traces = new Map<string, TraceRecord>()

function registerTrace(result: EmbedResult, asset_id: string, start: number, ready: number, owner: Account) {
  artifacts.set(result.artifact_id, { value: result, owner: owner.account_id })
  traces.set(result.trace_id, {
    trace_id: result.trace_id,
    asset_id,
    issued_at: timestamp(start),
    artifact_ready_at: timestamp(ready),
    requested_by: { account_id: owner.account_id, permissions_at_request: [...owner.permissions] },
  })
}
registerTrace(demoEmbed, 'asset_demo_source', now - 9 * 60_000, now - 8 * 60_000, account)
registerTrace({ ...demoEmbed, trace_id: demoNoWriteTraceId, artifact_id: 'artifact_demo_no_write' },
  'asset_demo_no_write', now - 4 * 60_000, now - 3 * 60_000, account)

function demoReview(scenario: Scenario, candidate: string): InvestigationReview {
  const review: InvestigationReview = { research_only: true, additional_trace_ids: [], review_intervals: [] }
  if (scenario === 'not_detected') return review

  if (scenario === 'inconclusive') {
    review.additional_trace_ids.push(demoTraceId)
    review.review_intervals.push({
      trace_id: demoTraceId, first_sample_ms: 80, last_sample_ms: 320, regular_hits: 0, short_hits: 1,
    })
    return review
  }

  review.review_intervals.push({
    trace_id: candidate, first_sample_ms: 400, last_sample_ms: 1300, regular_hits: 2, short_hits: 3,
  })
  if (scenario === 'candidate_found') {
    review.additional_trace_ids.push(demoNoWriteTraceId)
    review.review_intervals.push(
      { trace_id: demoNoWriteTraceId, first_sample_ms: 1200, last_sample_ms: 2100, regular_hits: 0, short_hits: 2 },
      { trace_id: candidate, first_sample_ms: 2200, last_sample_ms: 2900, regular_hits: 1, short_hits: 2 },
    )
  }
  return review
}

function resolveJob(job: NonNullable<ReturnType<typeof jobs.get>>): Job {
  if (job.value.status === 'succeeded' || job.value.status === 'failed') return job.value
  const elapsed = Date.now() - job.started
  if (elapsed < 450) return job.value
  const { job_id, type } = job.value
  if (elapsed < 2500) {
    return { job_id, type, status: 'running', progress: Math.floor(elapsed / 25), result: null, error: null }
  }

  if (job.input.type === 'embed') {
    const result = {
      artifact_id: 'artifact_' + crypto.randomUUID(),
      artifact_expires_at: timestamp(Date.now() + ttl),
      trace_id: 'trace_' + crypto.randomUUID().replaceAll('-', ''),
    }
    registerTrace(result, job.input.asset_id, job.started, Date.now(), job.owner)
    job.value = { job_id, type: 'embed', status: 'succeeded', progress: 100, result, error: null }
    return job.value
  }

  const scenario = scenarios.get(job.input.asset_id) ?? 'candidate_found'
  if (scenario === 'failed') {
    job.value = { job_id, type: 'extract', status: 'failed', progress: null, result: null,
      error: job.input.experimental_review
        ? { code: 'processing_failed', message: '无法获取复核所需的采样时间。' }
        : { code: 'media_decode_failed', message: '无法解码演示样本，请更换文件后重试。' } }
    return job.value
  }
  const candidate = scenario === 'unregistered' ? 'trace_demo_unregistered' : demoTraceId
  const decode_status = scenario === 'unregistered' ? 'candidate_found' : scenario
  job.value = { job_id, type: 'extract', status: 'succeeded', progress: 100, error: null,
    result: {
      decode_status,
      matches: decode_status === 'candidate_found' ? [{ trace_id: candidate, start_ms: 400, end_ms: 2900 }] : [],
      ...(job.input.experimental_review && { review: demoReview(scenario, candidate) }),
    } }
  return job.value
}

const respond = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers })
const error = (status: number, code: string, message: string, headers?: HeadersInit) => respond({ error: { code, message } }, status, headers)
const forbidden = () => error(403, 'forbidden', '当前账号没有此操作权限。')
const invalidRequest = (message: string) => error(422, 'invalid_request', message)
const jobPermission = (type: JobInput['type']): Permission => type === 'embed' ? 'watermark:embed' : 'watermark:extract'

function readJobInput(body: RequestInit['body']): JobInput | null {
  if (typeof body !== 'string') return null
  let input: Record<string, unknown>
  try {
    input = JSON.parse(body)
  } catch {
    return null
  }
  if (!input || typeof input.asset_id !== 'string' || !input.asset_id) return null
  const { type, asset_id, visible_watermark, experimental_review } = input
  const allowedKeys = ['type', 'asset_id', type === 'embed' ? 'visible_watermark' : 'experimental_review']
  if (Object.keys(input).some((key) => !allowedKeys.includes(key))) return null
  if (type === 'extract' && (experimental_review === undefined || typeof experimental_review === 'boolean')) {
    return { type, asset_id, experimental_review: experimental_review ?? false }
  }
  if (type === 'embed' && (visible_watermark === undefined || typeof visible_watermark === 'boolean')) {
    return { type, asset_id, visible_watermark: visible_watermark ?? false }
  }
  return null
}

export const mockFetch: Fetcher = async (url, init) => {
  await wait(150)
  const path = url.replace(/^\/api\/v1\//, '')
  if (path === 'health') return respond({ status: 'ok' })
  const headers = new Headers(init?.headers)
  const token = /^Bearer (\S+)$/i.exec(headers.get('Authorization') ?? '')?.[1]
  const owner = token ? mockAccounts.get(token) : undefined
  if (!owner) return error(401, 'unauthorized', '请提供有效的模拟凭证。', { 'WWW-Authenticate': 'Bearer' })
  if (path === 'me') return respond(owner)
  if (path === 'assets' && init?.method === 'POST') {
    if (!(init.body instanceof FormData)) return invalidRequest('请选择待处理的录像。')
    const file = init.body.get('file')
    const purpose = init.body.get('purpose')
    if ((purpose !== 'source' && purpose !== 'sample') || !(file instanceof File) || !file.size
      || init.body.getAll('file').length !== 1 || init.body.getAll('purpose').length !== 1
      || [...init.body.keys()].some((key) => key !== 'file' && key !== 'purpose')) {
      return invalidRequest('请选择一个非空文件并指定素材用途。')
    }
    if (!owner.permissions.includes(jobPermission(purpose === 'source' ? 'embed' : 'extract'))) return forbidden()
    if (file.size > maxUploadBytes) return error(413, 'file_too_large', '单个视频文件不能超过 512 MiB。')
    // The mock uses the file name and MIME type to stand in for server-side media probing.
    if (!hasSupportedVideoExtension(file.name)) {
      if (file.type.startsWith('video/')) return error(415, 'unsupported_media', '首轮联调支持 MP4、MOV 或 MKV。')
      return error(422, 'media_probe_failed', '无法识别该文件或未找到视频轨。')
    }
    const asset: Asset = { asset_id: 'asset_' + crypto.randomUUID(), purpose, expires_at: timestamp(Date.now() + ttl) }
    assets.set(asset.asset_id, { value: asset, owner: owner.account_id })
    return respond(asset, 201)
  }
  if (path === 'jobs' && init?.method === 'POST') {
    const input = readJobInput(init.body)
    if (!input) return invalidRequest('任务参数无效。')
    if (!owner.permissions.includes(jobPermission(input.type))) return forbidden()
    const key = headers.get('Idempotency-Key')
    if (!key) return invalidRequest('缺少任务重试标识。')
    const submissionKey = JSON.stringify([owner.account_id, key])
    const submittedInput = JSON.stringify(input)
    const previous = submissions.get(submissionKey)
    if (previous && previous.input !== submittedInput) {
      return error(409, 'idempotency_conflict', '该任务标识已用于另一组参数。')
    }
    const id = previous?.id ?? ('job_' + crypto.randomUUID())
    if (!previous) {
      const asset = assets.get(input.asset_id)
      if (!asset || asset.owner !== owner.account_id || Date.parse(asset.value.expires_at) <= Date.now()) {
        return error(404, 'asset_not_found', '素材不存在、已失效或不可访问。')
      }
      if (asset.value.purpose !== (input.type === 'embed' ? 'source' : 'sample')) return invalidRequest('素材用途与任务不匹配。')
      submissions.set(submissionKey, { input: submittedInput, id })
      jobs.set(id, { input, started: Date.now(), owner,
        value: { job_id: id, type: input.type, status: 'queued', progress: null, result: null, error: null } })
    }
    const job = jobs.get(id)!
    return respond({ job_id: id, status: resolveJob(job).status }, 202, { Location: '/api/v1/jobs/' + id })
  }
  const [resource, encodedId] = path.split('/')
  const id = encodedId ? decodeURIComponent(encodedId) : ''
  if (resource === 'jobs') {
    const job = jobs.get(id)
    const value = job?.owner.account_id === owner.account_id ? resolveJob(job)
      : owner === account ? demoEntries.find((entry) => entry.job.job_id === id)?.job : undefined
    if (value) return respond(value)
    return error(404, 'job_not_found', '任务不存在或不可访问。')
  }
  if (resource === 'traces') {
    if (!owner.permissions.includes('trace:read')) return forbidden()
    const trace = traces.get(id)
    if (trace) return respond(trace)
    return error(404, 'trace_not_found', '未查到该编号的登记记录，需进一步人工核对。')
  }
  if (resource === 'artifacts') {
    if (!owner.permissions.includes('watermark:embed')) return forbidden()
    const artifact = artifacts.get(id)
    if (artifact?.owner === owner.account_id && Date.parse(artifact.value.artifact_expires_at) > Date.now()) {
      try {
        const { response } = await fetchDemoVideo()
        return new Response(response.body, {
          headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': 'attachment; filename="watermark-demo.mp4"' },
        })
      } catch (cause) {
        return error(503, 'demo_file_unavailable', cause instanceof Error ? cause.message : '演示视频暂不可下载。')
      }
    }
    return error(404, 'artifact_not_found', '成品已到期或不可访问。')
  }
  return error(404, 'resource_not_found', '未找到对应资源。')
}

export function createDemoApi(role: DemoRole) {
  return createApi((url, init) => {
    const headers = new Headers(init?.headers)
    headers.set('Authorization', 'Bearer ' + demoTokens[role])
    return mockFetch(url, { ...init, headers })
  })
}
export const setDemoScenario = (assetId: string, scenario: Scenario) => scenarios.set(assetId, scenario)
