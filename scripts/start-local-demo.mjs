import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { access } from 'node:fs/promises'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const frontendRoot = fileURLToPath(new URL('..', import.meta.url))
const backendRoot = resolve(frontendRoot, '..', 'video-watermark-trace-backend')
const host = '127.0.0.1'
const apiPort = 8000
const frontendPort = 5173
const url = 'http://' + host + ':' + frontendPort

const { values } = parseArgs({ options: {
  help: { type: 'boolean', short: 'h' },
  python: { type: 'string' },
  'worker-python': { type: 'string' },
  model: { type: 'string' },
} })

if (values.help) {
  console.log('Usage: node scripts/start-local-demo.mjs [--python EXE] [--worker-python EXE] [--model FILE]')
  console.log('Environment: VWT_DEMO_PYTHON, VWT_DEMO_WORKER_PYTHON, VWT_DEMO_WORKER_PYTHONPATH.')
  console.log('Local defaults can be set in .env.demo.local.')
  console.log('The backend keeps using its existing config.yml and VWT_* settings.')
} else {
  try {
    await startDemo()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

function checkPort(port) {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', (error) => reject(new Error('无法使用本机端口 ' + port + '（' + error.code + '）。')))
    server.listen(port, host, () => server.close(resolvePort))
  })
}

async function canReachApi() {
  try {
    const response = await fetch(url + '/api/v1/health', { signal: AbortSignal.timeout(1000) })
    return response.ok && (await response.json()).status === 'ok'
  } catch {
    return false
  }
}

function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    if (result.status === 0) return
  }
  child.kill()
}

async function startDemo() {
  try {
    process.loadEnvFile(resolve(frontendRoot, '.env.demo.local'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  await access(resolve(backendRoot, 'vwt_api', 'app.py')).catch(() => {
    throw new Error('需要将 video-watermark-trace-backend 放在前端仓库的同级目录。')
  })
  await Promise.all([checkPort(apiPort), checkPort(frontendPort)])
  const { createServer: createViteServer } = await import('vite')
  const python = values.python ?? process.env.VWT_DEMO_PYTHON ?? 'python'
  const workerPython = values['worker-python'] ?? process.env.VWT_DEMO_WORKER_PYTHON ?? python
  const [exporter, investigator] = Array.from({ length: 2 }, () => randomBytes(32).toString('base64url'))
  const env = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }
  delete env.VWT_DEV_EXPORT_TOKEN
  delete env.VWT_DEV_INVESTIGATOR_TOKEN
  if (values.model) env.VWT_VIDEOSEAL_MODEL = resolve(values.model)
  const workerEnv = { ...env }
  if (env.VWT_DEMO_WORKER_PYTHONPATH) workerEnv.PYTHONPATH = env.VWT_DEMO_WORKER_PYTHONPATH
  const children = []
  const stop = new AbortController()
  const quit = () => stop.abort()
  let workerReady = false
  let vite
  const input = createInterface({ input: process.stdin })
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  input.on('SIGINT', quit)
  input.on('line', (line) => {
    const command = line.trim().toLowerCase()
    if (command === 'q') return quit()
    if (command !== '1' && command !== '2') return
    const result = spawnSync('clip.exe', [], {
      input: command === '1' ? exporter : investigator, windowsHide: true, timeout: 3000,
    })
    console.log(result.status === 0 ? '已复制凭证。' : '无法复制凭证，请检查 Windows 剪贴板。')
  })

  function launch(name, exe, args, childEnv) {
    const child = spawn(exe, args, { cwd: backendRoot, env: childEnv, windowsHide: true })
    children.push(child)
    child.once('error', (error) => stop.abort(new Error(name + ' 启动失败（' + error.code + '）。')))
    child.once('exit', (code, signal) => {
      stop.abort(new Error(name + ' 已退出（' + (code ?? signal) + '）。'))
    })
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', (line) => {
        if (name === 'Worker' && /"event":\s*"ready"/.test(line)) workerReady = true
        console.log('[' + name + '] ' + line)
      })
    }
  }

  try {
    launch('API', python, ['-B', '-m', 'uvicorn', 'vwt_api.app:create_app', '--factory',
      '--host', host, '--port', String(apiPort), '--no-access-log'],
    { ...env, VWT_DEV_EXPORT_TOKEN: exporter, VWT_DEV_INVESTIGATOR_TOKEN: investigator })
    launch('Worker', workerPython, ['-B', '-m', 'vwt_api.worker'], workerEnv)
    vite = await createViteServer({ root: frontendRoot, server: { host, port: frontendPort, strictPort: true } })
    await vite.listen()
    const deadline = Date.now() + 90_000
    while (!stop.signal.aborted) {
      if (workerReady && await canReachApi()) break
      if (Date.now() >= deadline) throw new Error('等待 API 和 Worker 就绪超时，请查看上方日志。')
      await delay(250, undefined, { signal: stop.signal })
    }
    if (!stop.signal.aborted) {
      console.log('本地演示已就绪 ' + url)
      console.log('输入 1 并回车复制导出凭证，输入 2 并回车复制调查凭证。按 Ctrl+C 或输入 q 退出。')
      await new Promise((finish) => stop.signal.addEventListener('abort', finish, { once: true }))
    }
  } catch (error) {
    if (!stop.signal.aborted) throw error
  } finally {
    for (const child of children) stopChild(child)
    input.close()
    process.stdin.pause()
    await vite?.close()
    process.off('SIGINT', quit)
    process.off('SIGTERM', quit)
  }
  if (stop.signal.reason?.name !== 'AbortError') throw stop.signal.reason
  console.log('本地演示已停止。')
}
