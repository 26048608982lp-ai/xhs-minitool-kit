// serve.mjs — preview-kit 通用本地启动器（零依赖，Node 18+）
// 用法：
//   node preview-kit/serve.mjs [项目根目录] [--port 8140] [--title 显示名] [--game 项目id] [--no-open]
//   项目根目录缺省为当前目录，须含 game-dev.html（壳 iframe 的入口页；接入约定见 README）
// 做四件事：
//   ① 静态服务项目根目录（MIME + 越径防护 + 畸形 URL 防崩）
//   ② /_kit/ 映射到本仓根目录——壳内资源按 /_kit/preview-kit/… 取
//   ③ /healthz 返回项目指纹 JSON：验证脚本据此确认「这个端口跑的是哪个项目」，不必再扫指纹文件
//   ④ 端口被占自动顺延（最多试 20 个）；只监听 127.0.0.1
// 命令行只做静态服务。要「构建 → esbuild watch → 服务 → 开浏览器」一条龙的，在各项目的 dev.mjs 里
//   写几行配置后调用 startDev()——启动相关的逻辑只此一份，各项目不再各带一份启动代码
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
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
  --entry <路径> 壳 iframe 的入口页（默认 game-dev.html）。指向项目里的任意页面，如 pilot/stage.html
  --no-open      不自动打开浏览器（设了环境变量 CI 时也默认不打开）
  -h, --help     显示本说明

项目根目录须含 game-dev.html（预览台 iframe 的入口页），脚本按 /_kit/preview-kit/… 引用预览台内资源。

各项目的 dev.mjs 可以只写几行配置后调用 startDev()（构建 → esbuild watch → 服务 → 开浏览器），见 README「接入自己的项目」。`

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

// 拼接式入口：项目没有 game-dev.html 这个文件，由 transform 把 index.html 改写成开发入口（每次请求现拼，不留副本）
function sendEntry(res, root, transform) {
  const index = path.join(root, 'index.html')
  if (!fs.existsSync(index)) { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('index.html 不存在——先生成它'); return }
  let html
  try { html = transform(fs.readFileSync(index, 'utf8')) } catch (e) {
    res.writeHead(500, { 'Cache-Control': 'no-store' }); res.end('入口改写失败：' + e.message); return
  }
  if (!html) { res.writeHead(500, { 'Cache-Control': 'no-store' }); res.end('入口改写失败：没找到要替换的脚本引用'); return }
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' })
  res.end(html)
}

/** 启动一个预览服务。
 *  opts: { root, port?, game?, title?, open?, entry?, entryTransform? }
 *    open           为 true 时起好后打开浏览器（环境变量 CI 存在时不开）
 *    entry          壳 iframe 的入口页，相对项目根（默认 game-dev.html）。
 *                   给别的值就指向任意页面——如 pilot/stage.html（片场/演出预览这类非游戏页）。
 *                   入口页不必引用 /_kit/ 脚本：档位模拟靠 inject.js，而那要页面自己引。
 *    entryTransform (indexHtml) => 开发入口的 HTML：给了它，/game-dev.html 就不再是文件而是现拼的；返回空串视为改写失败 */
export async function startServer(opts = {}) {
  const root = path.resolve(opts.root || '.')
  const project = opts.game || path.basename(root)
  const title = opts.title || project
  // 入口名要带前导斜杠的形式给壳用：'game-dev.html' → '/game-dev.html'
  const entryName = String(opts.entry || 'game-dev.html').replace(/^\/+/, '')
  if (!opts.entryTransform && !fs.existsSync(path.join(root, entryName))) {
    throw new Error(`${root} 下没有 ${entryName}——预览台 iframe 的入口页（可用 entry 选项指向别的页面）`)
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
      // entry 也报出去：drive.mjs 的 open() 靠它决定壳 URL 里的 ?entry=（否则退回 game-dev.html）
      res.end(JSON.stringify({ ok: true, kit: 'preview-kit', version: VERSION, project, root, port: realPort, pid: process.pid, startedAt, entry: entryName }))
      return
    }
    if (urlPath.startsWith('/_kit/')) {
      const kitFile = path.normalize(path.join(KIT_ROOT, urlPath.slice('/_kit/'.length)))
      if (!under(KIT_ROOT, kitFile)) { res.writeHead(403); res.end('forbidden'); return }
      return sendFile(res, kitFile)
    }
    if (opts.entryTransform && (urlPath === '/' || urlPath === '/game-dev.html')) return sendEntry(res, root, opts.entryTransform)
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
  const shellUrl = `${origin}/_kit/preview-kit/dev.html?title=${encodeURIComponent(title)}&game=${encodeURIComponent(project)}&entry=${encodeURIComponent(entryName)}`
  if (opts.open && !process.env.CI) openBrowser(shellUrl)
  return {
    server, origin, port: realPort, project, root, title, entry: entryName,
    shifted: wantPort !== 0 && realPort !== wantPort, // 0 = 随机分配，谈不上顺延
    shellUrl,
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })
  }
}

/** 一键开发：构建 → esbuild watch → 预览服务 → 打开浏览器。各项目的 dev.mjs 写几行配置后调用它。
 *  opts 在 startServer 的参数之上多三项：
 *    build  默认 root 下有 build.mjs 就先跑一次（node build.mjs）；给 false 跳过
 *    watch  { entry, outfile, target? }：用 esbuild 监听重打包（target 默认 chrome61）；不给就不起监听
 *    open   默认 true；命令行带 --no-open 或设了环境变量 CI 时为 false
 *  返回 startServer 的结果，另加 stop()：关掉监听与服务。esbuild 监听进程退出时，本进程随之退出 */
export async function startDev(opts = {}) {
  const root = path.resolve(opts.root || '.')
  const open = opts.open !== undefined ? !!opts.open : (!process.env.CI && !process.argv.includes('--no-open'))
  const build = opts.build === undefined ? fs.existsSync(path.join(root, 'build.mjs')) : !!opts.build
  if (build) {
    console.log('[dev] build ...')
    execFileSync(process.execPath, ['build.mjs'], { cwd: root, stdio: 'inherit' })
  }
  let watcher = null
  if (opts.watch) {
    const w = opts.watch
    // forever：后台 / 无 stdin 的环境下，默认的 watch 会在 stdin 关闭时自停。
    // npx 在 Windows 上是 .cmd，必须经 shell 启动；路径加引号后拼成一条命令，不带参数数组（Node 24 起那样会报弃用警告）
    const q = s => '"' + String(s).replace(/"/g, '') + '"'
    const cmd = ['npx esbuild', q(w.entry), '--bundle', '--format=iife', `--target=${w.target || 'chrome61'}`,
      '--outfile=' + q(w.outfile), '--legal-comments=none', '--log-level=info', '--watch=forever'].join(' ')
    watcher = spawn(cmd, { cwd: root, stdio: 'inherit', shell: true })
    watcher.on('exit', code => { console.log(`[dev] esbuild watch 退出 (${code})`); process.exit(code ?? 0) })
  }
  const srv = await startServer({ ...opts, root, open })
  console.log(`[dev] ${srv.project} · ${srv.origin}   （/healthz 可查项目指纹${srv.shifted ? `；端口被占，已从 ${opts.port ?? DEFAULT_PORT} 顺延` : ''}）`)
  console.log(`[dev] 壳   ${srv.shellUrl}`)
  console.log(`[dev] 裸页 ${srv.origin}/${srv.entry}   （不经壳：不模拟窗口尺寸与安全区）`)
  return { ...srv, stop: async () => { if (watcher) watcher.kill(); await srv.close() } }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { console.log(HELP); return }
  const s = await startServer({ ...opts, open: !opts.noOpen })
  if (s.shifted) console.log(`[preview-kit] 端口 ${opts.port} 被占，已顺延到 ${s.port}`)
  console.log(`[preview-kit] ${s.project} · ${s.origin}   （/healthz 可查项目指纹）`)
  console.log(`[preview-kit] 壳   ${s.shellUrl}`)
  console.log(`[preview-kit] 裸页 ${s.origin}/${s.entry}   （不经壳：不模拟窗口尺寸与安全区）`)
}

const invokedAsMain = process.argv[1] &&
  process.platform === 'win32'
    ? path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
    : path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedAsMain) main().catch(err => { console.error('[preview-kit] 启动失败：' + err.message); process.exit(1) })
