export type Permission = 'watermark:embed' | 'watermark:extract' | 'trace:read'
export type Account = { account_id: string; permissions: Permission[] }
export type Purpose = 'source' | 'sample'
export const maxUploadBytes = 512 * 1024 * 1024
export const supportedVideoExtensions = ['mp4', 'mov', 'mkv']
export function hasSupportedVideoExtension(filename: string) {
  const extension = /\.([^.]+)$/.exec(filename)?.[1].toLowerCase() ?? ''
  return supportedVideoExtensions.includes(extension)
}
export type Asset = { asset_id: string; purpose: Purpose; expires_at: string }
export type Recording = {
  recording_id: string
  camera_id: string
  starts_at: string
  ends_at: string
}
export type RecordingCatalog = { recordings: Recording[] }
export type JobType = 'embed' | 'extract'
export type JobInput =
  | { type: 'embed'; asset_id: string; visible_watermark?: boolean; experimental_review?: never }
  | { type: 'extract'; asset_id: string; visible_watermark?: never; experimental_review?: boolean }
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed'
export type PlaybackState = {
  session_id: string
  recording_id: string
  expires_at: string
  status: JobStatus
  error_code: string | null
}
export type PackageViewStatus = { expires_at: string }
export type AcceptedJob = { job_id: string; status: JobStatus }
export type JobError = { code: string; message: string }
type ApiErrorResponse = { error: JobError }
export type EmbedResult = { artifact_id: string; artifact_expires_at: string; trace_id: string }
export type Match = { trace_id: string; start_ms: number | null; end_ms: number | null }
export type ReviewInterval = {
  trace_id: string
  first_sample_ms: number
  last_sample_ms: number
  regular_hits: number
  short_hits: number
}
export type InvestigationReview = {
  research_only: true
  additional_trace_ids: string[]
  review_intervals: ReviewInterval[]
}
export type ExtractResult = {
  decode_status: 'candidate_found' | 'not_detected' | 'inconclusive'
  matches: Match[]
  review?: InvestigationReview
}
export type Job = { job_id: string; progress: number | null } & (
  | { type: JobType; status: 'queued' | 'running'; result: null; error: null }
  | { type: JobType; status: 'failed'; result: null; error: JobError }
  | { type: 'embed'; status: 'succeeded'; result: EmbedResult; error: null }
  | { type: 'extract'; status: 'succeeded'; result: ExtractResult; error: null }
)
type ExportTraceRecord = {
  trace_id: string
  asset_id: string
  issued_at: string
  artifact_ready_at: string
  requested_by: { account_id: string; permissions_at_request: Permission[] }
  recording_source?: Recording
}
type PlaybackTraceRecord = {
  record_type: 'playback'
  trace_id: string
  session_id: string
  account_id: string
  session_created_at: string
  issued_at: string
  playback_ready_at: string
  recording_source: Recording
}
export type TraceRecord = ExportTraceRecord | PlaybackTraceRecord
export type TerminalEvent = {
  event_id: string
  artifact_id: string
  trace_id: string
  occurred_at: string
  received_at: string
  outcome: 'succeeded' | 'failed' | 'blocked'
  source: 'terminal' | 'simulation'
  terminal_id: string
  actor_account_id: string
  readback: 'not_checked' | 'matched' | 'mismatched' | 'read_failed'
  device_label?: string
  failure_code?: 'device_unavailable' | 'target_exists' | 'create_failed' | 'write_failed'
    | 'flush_failed' | 'close_failed' | 'io_error' | 'policy_denied'
}
export type TerminalEventPage = { items: TerminalEvent[]; next_cursor: string | null }
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>
export type ApiClient = ReturnType<typeof createApi>

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export function createApi(request: Fetcher) {
  const prefix = '/api/v1'
  const packagePath = (id: string) => prefix + '/export-packages/' + encodeURIComponent(id)

  async function send(url: string, init?: RequestInit) {
    const response = await request(url, init)
    if (!response.ok) {
      const body: ApiErrorResponse | null = await response.json().catch(() => null)
      throw new ApiError(
        response.status,
        body?.error?.code ?? 'request_failed',
        body?.error?.message ?? '请求未完成，请稍后重试。',
      )
    }
    return response
  }

  async function json<T>(url: string, init?: RequestInit): Promise<T> {
    return (await send(url, init)).json()
  }

  return {
    health: (signal?: AbortSignal) => json<{ status: 'ok' }>(prefix + '/health', { signal }),
    me: (signal?: AbortSignal) => json<Account>(prefix + '/me', { signal }),
    listRecordings: (signal?: AbortSignal) => json<RecordingCatalog>(prefix + '/recordings', { signal }),
    stageRecordingAsset(recordingId: string, signal?: AbortSignal) {
      const timeout = AbortSignal.timeout(150_000)
      return json<Asset>(prefix + '/recordings/' + encodeURIComponent(recordingId) + '/assets', {
        method: 'POST',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
    },
    listPlaybackRecordings: (signal?: AbortSignal) => json<RecordingCatalog>(prefix + '/playback-recordings', { signal }),
    startPlayback(recordingId: string, signal?: AbortSignal) {
      return json<PlaybackState>(prefix + '/recordings/' + encodeURIComponent(recordingId) + '/playback-sessions', {
        method: 'POST',
        signal,
      })
    },
    getPlaybackState(sessionId: string, signal?: AbortSignal) {
      return json<PlaybackState>(prefix + '/playback-sessions/' + encodeURIComponent(sessionId), { signal })
    },
    async getPlaybackMedia(sessionId: string, signal?: AbortSignal) {
      const response = await send(prefix + '/playback-sessions/' + encodeURIComponent(sessionId) + '/media', { signal })
      return response.blob()
    },
    getPackageViewStatus(packageId: string, signal?: AbortSignal) {
      return json<PackageViewStatus>(packagePath(packageId) + '/view-status', { signal })
    },
    async readPackageMedia(packageId: string, password: string, signal?: AbortSignal) {
      const response = await send(packagePath(packageId) + '/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
        signal,
      })
      return response.blob()
    },
    upload(file: File, purpose: Purpose, signal?: AbortSignal) {
      const form = new FormData()
      form.append('file', file)
      form.append('purpose', purpose)
      return json<Asset>(prefix + '/assets', { method: 'POST', body: form, signal })
    },
    async submit(input: JobInput, key: string, signal?: AbortSignal) {
      const response = await send(prefix + '/jobs', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify(input),
      })
      const job: AcceptedJob = await response.json()
      const fallback = prefix + '/jobs/' + encodeURIComponent(job.job_id)
      const location = response.headers.get('Location')
      return { ...job, location: location === fallback ? location : fallback }
    },
    job: (location: string, signal?: AbortSignal) => json<Job>(location, { signal }),
    trace: (id: string, signal?: AbortSignal) => json<TraceRecord>(prefix + '/traces/' + encodeURIComponent(id), { signal }),
    listTerminalEvents(id: string, cursor: string | null, signal?: AbortSignal) {
      const query = cursor === null ? '' : '?' + new URLSearchParams({ cursor })
      return json<TerminalEventPage>(prefix + '/traces/' + encodeURIComponent(id) + '/terminal-events' + query, { signal })
    },
    async artifact(id: string, signal?: AbortSignal) {
      const response = await send(prefix + '/artifacts/' + encodeURIComponent(id), { signal })
      const disposition = response.headers.get('Content-Disposition') ?? ''
      const plainName = /filename="?([^";]+)"?/i.exec(disposition)?.[1]
      const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1]
      let filename = plainName ?? 'watermarked-video.mp4'
      if (encodedName) {
        try { filename = decodeURIComponent(encodedName.trim()) } catch { /* Use plain name. */ }
      }
      return { blob: await response.blob(), filename }
    },
  }
}

export function createHttpApi(token?: string, onUnauthorized?: () => void) {
  return createApi(async (url, init) => {
    const headers = new Headers(init?.headers)
    if (token) headers.set('Authorization', 'Bearer ' + token)
    const response = await fetch(url, {
      ...init, headers, mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-store',
    })
    if (token && response.status === 401 && !init?.signal?.aborted) onUnauthorized?.()
    return response
  })
}
