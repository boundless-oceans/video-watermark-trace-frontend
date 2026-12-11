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
const personalCredentialHint = '请使用后端账号管理命令签发的个人凭证。'

const { values } = parseArgs({ options: {
  help: { type: 'boolean', short: 'h' },
  check: { type: 'boolean' },
  python: { type: 'string' },
  'worker-python': { type: 'string' },
  model: { type: 'string' },
} })

if (values.help) {
  console.log('Usage: node scripts/start-local-demo.mjs [--check] [--python EXE] [--worker-python EXE] [--model FILE]')
  console.log('--check validates local prerequisites without launching the services.')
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

function runPython(label, exe, childEnv, code) {
  const result = spawnSync(exe, ['-B', '-c', code], {
    cwd: backendRoot, env: childEnv, encoding: 'utf8', timeout: 20_000, windowsHide: true,
  })
  if (result.error) throw new Error(label + ' Python 无法运行（' + result.error.code + '）。')
  if (result.status !== 0) {
    const detail = result.stderr?.trim() || '进程退出（' + (result.status ?? result.signal) + '）'
    throw new Error(label + ' 检查失败。\n' + detail)
  }
  return result.stdout.trim()
}

function readAuthMode(python, env) {
  const mode = runPython('API', python, env, [
    ...(values.check ? ['import uvicorn', 'from vwt_api.app import create_app'] : []),
    'from vwt_api.config import load_settings',
    'print(getattr(load_settings(), "auth_mode", "dev"))',
  ].join('\n'))
  if (mode !== 'dev' && mode !== 'local') throw new Error('无法识别后端的认证模式，请检查配置。')
  return mode
}

function checkOnlinePackage(python, env) {
  runPython('在线外发包', python, env, [
    'try:',
    '    from vwt_api.config import require_package_server_key',
    'except ImportError:',
    '    raise SystemExit("当前后端不支持在线外发包。") from None',
    'from vwt_api.errors import ApiError',
    'try:',
    '    require_package_server_key()',
    'except ApiError:',
    '    raise SystemExit("VWT_PACKAGE_SERVER_KEY 必须是 64 位十六进制字符。") from None',
    'try:',
    '    import vwt_api.export_package',
    'except ImportError:',
    '    raise SystemExit("API 使用的 Python 无法加载封包依赖，请检查 cryptography>=44。") from None',
  ].join('\n'))
  console.log('在线外发包检查通过。')
}

function checkWorker(workerPython, workerEnv) {
  runPython('Worker', workerPython, workerEnv, [
    'from shutil import which',
    'from vwt_api.config import load_settings',
    'from vwt_api.worker import main',
    'settings = load_settings()',
    'for binary in (settings.ffmpeg, settings.ffprobe):',
    '    if which(binary) is None:',
    '        raise SystemExit(f"FFmpeg/FFprobe executable not found: {binary}")',
    'if settings.videoseal_model is None:',
    '    raise SystemExit("Set videoseal_model in config.yml or VWT_VIDEOSEAL_MODEL.")',
    'try:',
    '    with settings.videoseal_model.open("rb") as model:',
    '        if not model.read(1):',
    '            raise SystemExit(f"VideoSeal model is empty: {settings.videoseal_model}")',
    'except OSError as error:',
    '    raise SystemExit(f"Cannot read VideoSeal model: {error}")',
    'import torch',
  ].join('\n'))
  console.log('Worker 检查通过。')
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
  const viteModule = await import('vite').catch((error) => {
    throw new Error('无法加载 Vite，请先在前端仓库安装依赖。\n' + error.message)
  })
  const python = values.python ?? process.env.VWT_DEMO_PYTHON ?? 'python'
  const workerPython = values['worker-python'] ?? process.env.VWT_DEMO_WORKER_PYTHON ?? python
  const env = { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }
  delete env.VWT_DEV_EXPORT_TOKEN
  delete env.VWT_DEV_INVESTIGATOR_TOKEN
  if (values.model) env.VWT_VIDEOSEAL_MODEL = resolve(values.model)
  const authMode = readAuthMode(python, env)
  const workerEnv = { ...env }
  if (env.VWT_DEMO_WORKER_PYTHONPATH) workerEnv.PYTHONPATH = env.VWT_DEMO_WORKER_PYTHONPATH
  if (values.check) {
    console.log('API 检查通过。认证模式 ' + authMode)
    if (env.VWT_PACKAGE_SERVER_KEY !== undefined) checkOnlinePackage(python, env)
    checkWorker(workerPython, workerEnv)
    console.log('Vite 可加载，本机 8000 和 5173 端口可用。')
    return
  }
  const devTokens = authMode === 'dev' ? [randomBytes(32).toString('base64url'), randomBytes(32).toString('base64url')] : undefined
  const apiEnv = devTokens ? { ...env, VWT_DEV_EXPORT_TOKEN: devTokens[0], VWT_DEV_INVESTIGATOR_TOKEN: devTokens[1] } : env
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
    if (!devTokens) {
      console.log(personalCredentialHint)
      return
    }
    const result = spawnSync('clip.exe', [], {
      input: devTokens[Number(command) - 1], windowsHide: true, timeout: 3000,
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
      '--host', host, '--port', String(apiPort), '--no-access-log'], apiEnv)
    launch('Worker', workerPython, ['-B', '-m', 'vwt_api.worker'], workerEnv)
    vite = await viteModule.createServer({ root: frontendRoot, server: { host, port: frontendPort, strictPort: true } })
    await vite.listen()
    const deadline = Date.now() + 90_000
    while (!stop.signal.aborted) {
      if (workerReady && await canReachApi()) break
      if (Date.now() >= deadline) throw new Error('等待 API 和 Worker 就绪超时，请查看上方日志。')
      await delay(250, undefined, { signal: stop.signal })
    }
    if (!stop.signal.aborted) {
      console.log('本地演示已就绪 ' + url)
      console.log('认证模式 ' + authMode)
      console.log(devTokens ? '输入 1 并回车复制导出凭证，输入 2 并回车复制调查凭证。' : personalCredentialHint)
      console.log('按 Ctrl+C 或输入 q 退出。')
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
