import {
  createApi, type Account, type Asset, type EmbedResult, type Fetcher,
  type Job, type JobInput, type TraceRecord,
} from './api'
import { fetchDemoVideo } from './demo-video'

export type Scenario = 'candidate_found' | 'not_detected' | 'inconclusive' | 'failed' | 'unregistered'
export type JobEntry = { job: Job; filename: string; submittedAt: number }

const account: Account = {
  account_id: 'demo-operator',
  permissions: ['watermark:embed', 'watermark:extract', 'trace:read'],
}
export const demoTraceId = 'trace_demo_7f2b96'
const now = Date.now()
const ttl = 24 * 60 * 60 * 1000
const timestamp = (time: number) => new Date(time).toISOString()
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const demoEmbed: EmbedResult = {
  artifact_id: 'artifact_demo',
  artifact_expires_at: timestamp(now + ttl),
  trace_id: demoTraceId,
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

const assets = new Map<string, Asset>()
const scenarios = new Map<string, Scenario>()
const jobs = new Map<string, { input: JobInput; started: number; value: Job }>()
const submissions = new Map<string, { input: string; id: string }>()
const artifacts = new Map([[demoEmbed.artifact_id, demoEmbed]])
const traces = new Map<string, TraceRecord>()

function registerTrace(result: EmbedResult, asset_id: string, start: number, ready: number) {
  artifacts.set(result.artifact_id, result)
  traces.set(result.trace_id, {
    trace_id: result.trace_id,
    asset_id,
    issued_at: timestamp(start),
    artifact_ready_at: timestamp(ready),
    requested_by: { account_id: account.account_id, permissions_at_request: [...account.permissions] },
  })
}
registerTrace(demoEmbed, 'asset_demo_source', now - 9 * 60_000, now - 8 * 60_000)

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
    registerTrace(result, job.input.asset_id, job.started, Date.now())
    job.value = { job_id, type: 'embed', status: 'succeeded', progress: 100, result, error: null }
    return job.value
  }

  const scenario = scenarios.get(job.input.asset_id) ?? 'candidate_found'
  if (scenario === 'failed') {
    job.value = { job_id, type: 'extract', status: 'failed', progress: null, result: null,
      error: { code: 'media_decode_failed', message: '无法解码演示样本，请更换文件后重试。' } }
    return job.value
  }
  const candidate = scenario === 'unregistered' ? 'trace_demo_unregistered' : demoTraceId
  const decode_status = scenario === 'unregistered' ? 'candidate_found' : scenario
  job.value = { job_id, type: 'extract', status: 'succeeded', progress: 100, error: null,
    result: {
      decode_status,
      matches: decode_status === 'candidate_found' ? [{ trace_id: candidate, start_ms: 400, end_ms: 2900 }] : [],
    } }
  return job.value
}

const respond = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers })
const error = (status: number, code: string, message: string) => respond({ error: { code, message } }, status)

const mockFetch: Fetcher = async (url, init) => {
  await wait(150)
  const path = url.replace(/^\/api\/v1\//, '')
  if (path === 'me') return respond(account)
  if (path === 'health') return respond({ status: 'ok' })
  if (path === 'assets' && init?.method === 'POST') {
    if (!(init.body instanceof FormData)) return error(422, 'invalid_request', '请选择待处理的录像。')
    const file = init.body.get('file')
    const purpose = init.body.get('purpose')
    if (!(file instanceof File) || !file.size || (purpose !== 'source' && purpose !== 'sample')) {
      return error(422, 'invalid_request', '请选择非空视频文件。')
    }
    const asset: Asset = { asset_id: 'asset_' + crypto.randomUUID(), purpose, expires_at: timestamp(Date.now() + ttl) }
    assets.set(asset.asset_id, asset)
    return respond(asset, 201)
  }
  if (path === 'jobs' && init?.method === 'POST') {
    const input = JSON.parse(String(init.body)) as JobInput
    const key = new Headers(init.headers).get('Idempotency-Key')
    if (!key) return error(422, 'invalid_request', '缺少任务重试标识。')
    const previous = submissions.get(key)
    if (previous && previous.input !== JSON.stringify(input)) {
      return error(409, 'idempotency_conflict', '该任务标识已用于另一组参数。')
    }
    const id = previous?.id ?? ('job_' + crypto.randomUUID())
    if (!previous) {
      const asset = assets.get(input.asset_id)
      if (!asset || Date.parse(asset.expires_at) <= Date.now()) return error(404, 'asset_not_found', '素材已失效，请重新选择文件。')
      if (asset.purpose !== (input.type === 'embed' ? 'source' : 'sample')) return error(422, 'invalid_request', '素材用途与任务不匹配。')
      submissions.set(key, { input: JSON.stringify(input), id })
      jobs.set(id, { input, started: Date.now(),
        value: { job_id: id, type: input.type, status: 'queued', progress: null, result: null, error: null } })
    }
    const job = jobs.get(id)!
    return respond({ job_id: id, status: resolveJob(job).status }, 202, { Location: '/api/v1/jobs/' + id })
  }
  const [resource, encodedId] = path.split('/')
  const id = encodedId ? decodeURIComponent(encodedId) : ''
  if (resource === 'jobs') {
    const job = jobs.get(id)
    const value = job ? resolveJob(job) : demoEntries.find((entry) => entry.job.job_id === id)?.job
    if (value) return respond(value)
  }
  if (resource === 'traces') {
    const trace = traces.get(id)
    if (trace) return respond(trace)
    return error(404, 'trace_not_found', '未查到该编号的登记记录，需进一步人工核对。')
  }
  if (resource === 'artifacts') {
    const artifact = artifacts.get(id)
    if (artifact && Date.parse(artifact.artifact_expires_at) > Date.now()) {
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

export const api = createApi(mockFetch)
export const setDemoScenario = (assetId: string, scenario: Scenario) => scenarios.set(assetId, scenario)
