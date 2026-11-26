// serve.mjs — preview-kit 通用本地启动器（零依赖，Node 18+）
// 用法：
//   node preview-kit/serve.mjs [项目根目录] [--port 8140] [--title 显示名] [--game 项目id] [--no-open]
//   项目根目录缺省为当前目录，须含 game-dev.html（壳 iframe 的入口页；接入约定见 README）
// 做四件事：
//   ① 静态服务项目根目录（MIME + 越径防护 + 畸形 URL 防崩）
//   ② /_kit/ 映射到本仓根目录——壳内资源按 /_kit/preview-kit/… 取，与业务仓 dev.mjs 的映射是同一套 URL
//   ③ /healthz 返回项目指纹 JSON：验证脚本据此确认「这个端口跑的是哪个项目」，不必再扫指纹文件
//   ④ 端口被占自动顺延（最多试 20 个）；只监听 127.0.0.1
// 不做构建与 watch：需要时让构建工具各自跑，或用 --root 指向已有 dev.mjs 的项目目录
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT_ROOT = path.resolve(HERE, '..')
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version
const DEFAULT_PORT = 8140
const PORT_RETRIES = 20
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.woff': 'font/woff', '.woff2': 'font/woff2'
}

export function parseArgs(argv) {
  const opts = { root: '.', port: DEFAULT_PORT, title: '', game: '', noOpen: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') opts.help = true
    else if (a === '--no-open') opts.noOpen = true
    else if (a === '--port' || a === '--title' || a === '--game' || a === '--root') opts[a.slice(2)] = argv[++i]
    else if (!a.startsWith('-')) opts.root = a
    else throw new Error('未知参数 ' + a + '（--help 查看用法）')
  }
  opts.port = Number(opts.port)
  if (!Number.isInteger(opts.port) || opts.port < 0) throw new Error('--port 须为非负整数（0 = 系统随机分配）')
  return opts
}

const HELP = `preview-kit ${VERSION} — 小红书小工具本地预览台启动器

用法：node preview-kit/serve.mjs [项目根目录] [选项]

  --port <n>     起始端口（默认 ${DEFAULT_PORT}；被占自动顺延；0 = 系统随机分配）
  --title <名>   壳顶栏显示名（默认 = 项目 id）
  --game <id>    项目 id：截图文件名前缀、/healthz 的 project（默认 = 根目录名）
  --no-open      不自动打开浏览器（设了环境变量 CI 时也默认不打开）
  -h, --help     显示本说明

项目根目录须含 game-dev.html（壳 iframe 的入口页），脚本按 /_kit/preview-kit/… 引用壳内资源。`

// 目录边界：file 必须等于 base 或位于 base 之下（不能用裸 startsWith——/a/b 会放过 /a/bc）
function under(base, file) {
  return file === base || file.startsWith(base + path.sep)
}

function sendFile(res, file) {
  let stat
  try { stat = fs.statSync(file) } catch { stat = null }
  if (!stat) { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('not found'); return }
  if (stat.isDirectory()) return sendFile(res, path.join(file, 'index.html'))
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  })
  const stream = fs.createReadStream(file)
  // 文件读的过程中出问题（正被构建工具改写、刚被删）就收尾——没人接的 error 事件会让整个进程退出
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500, { 'Cache-Control': 'no-store' })
    res.end()
  })
  stream.pipe(res)
}

function openBrowser(url) {
  const win = process.platform === 'win32'
  const child = spawn(win ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
    win ? ['/c', 'start', '', url] : [url], { stdio: 'ignore', detached: true })
  child.on('error', () => { /* 打不开不影响服务，手动访问终端里打印的地址即可 */ })
  child.unref()
}

function listenOnce(server, port) {
  return new Promise((resolve, reject) => {
    const onError = err => { server.removeListener('error', onError); reject(err) }
    server.once('error', onError)
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', onError); resolve(server.address().port) })
  })
}

/** 启动一个预览服务。opts 同命令行参数；返回 { server, origin, port, project, root, close } */
export async function startServer(opts = {}) {
  const root = path.resolve(opts.root || '.')
  const project = opts.game || path.basename(root)
  const title = opts.title || project
  if (!fs.existsSync(path.join(root, 'game-dev.html'))) {
    throw new Error(`${root} 下没有 game-dev.html——项目根目录须含它（壳 iframe 的入口页）`)
  }
  const wantPort = Number.isInteger(opts.port) ? opts.port : DEFAULT_PORT
  const startedAt = new Date().toISOString()
  let realPort = wantPort

  const server = http.createServer((req, res) => {
    let urlPath
    try { urlPath = decodeURIComponent((req.url || '/').split('?')[0]) } catch { res.writeHead(400); res.end('bad request'); return }
    if (urlPath === '/favicon.ico') { res.writeHead(204); res.end(); return }
    if (urlPath === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ ok: true, kit: 'preview-kit', version: VERSION, project, root, port: realPort, pid: process.pid, startedAt }))
      return
    }
    if (urlPath.startsWith('/_kit/')) {
      const kitFile = path.normalize(path.join(KIT_ROOT, urlPath.slice('/_kit/'.length)))
      if (!under(KIT_ROOT, kitFile)) { res.writeHead(403); res.end('forbidden'); return }
      return sendFile(res, kitFile)
    }
    const file = path.normalize(path.join(root, urlPath))
    if (!under(root, file)) { res.writeHead(403); res.end('forbidden'); return }
    return sendFile(res, file)
  })

  for (let attempt = 0; ; attempt++) {
    try { realPort = await listenOnce(server, wantPort === 0 ? 0 : wantPort + attempt); break } catch (err) {
      if (err.code !== 'EADDRINUSE' || wantPort === 0 || attempt >= PORT_RETRIES) throw err
    }
  }
  const origin = `http://127.0.0.1:${realPort}`
  return {
    server, origin, port: realPort, project, root,
    shifted: wantPort !== 0 && realPort !== wantPort, // 0 = 随机分配，谈不上顺延
    shellUrl: `${origin}/_kit/preview-kit/dev.html?title=${encodeURIComponent(title)}&game=${encodeURIComponent(project)}`,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { console.log(HELP); return }
  const s = await startServer(opts)
  if (s.shifted) console.log(`[preview-kit] 端口 ${opts.port} 被占，已顺延到 ${s.port}`)
  console.log(`[preview-kit] ${s.project} · ${s.origin}   （/healthz 可查项目指纹）`)
  console.log(`[preview-kit] 壳   ${s.shellUrl}`)
  console.log(`[preview-kit] 裸页 ${s.origin}/game-dev.html   （不经壳：不模拟窗口尺寸与安全区）`)
  if (!opts.noOpen && !process.env.CI) openBrowser(s.shellUrl)
}

const invokedAsMain = process.argv[1] &&
  process.platform === 'win32'
    ? path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedAsMain) main().catch(err => { console.error('[preview-kit] 启动失败：' + err.message); process.exit(1) })
