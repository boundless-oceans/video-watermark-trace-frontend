import { parse } from 'yaml'

export async function fetchDemoVideo() {
  const base = new URL(import.meta.env.BASE_URL, window.location.href)
  const config = await fetch(new URL('config.yml', base), { cache: 'no-store', mode: 'same-origin' })
    .then((response) => response.ok ? response.text() : null)
    .catch(() => null)
  if (config === null) throw new Error('无法读取 public/config.yml，请检查配置文件是否存在。')

  let path: unknown
  try {
    path = parse(config, { maxAliasCount: 0 })?.demo_video
  } catch {
    throw new Error('public/config.yml 格式有误，请检查 YAML 写法。')
  }
  if (path == null || path === '') {
    throw new Error('请将测试 MP4 放入 public，并在 config.yml 中填写 demo_video。')
  }
  if (typeof path !== 'string' || !/\.mp4$/i.test(path) || /[\\:]/.test(path)) {
    throw new Error('demo_video 需要使用相对于 public 的 MP4 路径，例如 videos/test.mp4。')
  }
  const segments = path.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error('demo_video 需要使用相对于 public 的 MP4 路径，例如 videos/test.mp4。')
  }

  const url = new URL(segments.map(encodeURIComponent).join('/'), base)
  const response = await fetch(url, { mode: 'same-origin' }).catch(() => null)
  const contentType = response?.headers.get('Content-Type')?.split(';')[0].trim()
  if (!response?.ok || (contentType !== 'video/mp4' && contentType !== 'application/octet-stream')) {
    throw new Error('无法载入配置的 MP4，请检查文件名和路径。')
  }
  return { response, filename: segments[segments.length - 1] }
}
