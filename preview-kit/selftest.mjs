// selftest.mjs — preview-kit 自测：用驱动库把壳的每项能力在示例项目上跑一遍，核对返回值。
// 改过壳（dev.html / shell.js / inject.js / profiles.js）或驱动（serve / drive / cli）之后先跑它，全绿再跑各项目的 devcheck：
//   node preview-kit/selftest.mjs
// 三段：① 启动器 serve.mjs（含 startDev / 拼接式入口）② 壳 + example 的全部能力（含自动检出的夹具）③ 命令行。
// Playwright 的查找方式见 _pw.mjs 头注。有失败时退出码为 1。
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { startServer, startDev } from './serve.mjs'
import { launch, open } from './drive.mjs'

const execFileAsync = promisify(execFile)

const HERE = path.dirname(fileURLToPath(import.meta.url))
const KIT_ROOT = path.resolve(HERE, '..')
const EXAMPLE = path.join(KIT_ROOT, 'example')
const FIXTURE_MOUSE_ONLY = path.join(HERE, 'selftest', 'fixtures', 'mouse-only')
const FIXTURE_ENTRY = path.join(HERE, 'selftest', 'fixtures', 'injected-entry')
const OUT = path.join(HERE, 'selftest', 'out')

let pass = 0, fail = 0
function section(title) { console.log('\n== ' + title + ' ==') }
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name) }
  else { fail++; console.log('  ✗ ' + name + ' — ' + detail) }
}
const freePort = () => new Promise(resolve => {
  const probe = net.createServer().listen(0, '127.0.0.1', () => {
    const p = probe.address().port
    probe.close(() => resolve(p))
  })
})
function get(origin, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: new URL(origin).port, path: rawPath }, res => {
      let body = ''
      res.on('data', d => { body += d })
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }))
    })
    req.on('error', reject)
    req.end()
  })
}
const pngSize = file => { const b = fs.readFileSync(file); return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } }
const exists = file => fs.existsSync(file) && fs.statSync(file).size > 0

fs.rmSync(OUT, { recursive: true, force: true })

// 子进程跑 cli.mjs：必须异步——同步方式会堵住本进程的事件循环，launch() 起的预览服务就停止响应了。
// 放在顶层：③ 命令行 与 ④ 片场入口 两节都要用。
  const cli = async (...args) => {
    try {
      const r = await execFileAsync(process.execPath, [path.join(HERE, 'cli.mjs'), ...args], { encoding: 'utf8' })
      return { status: 0, stdout: r.stdout, stderr: r.stderr }
    } catch (e) { return { status: e.code, stdout: e.stdout || '', stderr: e.stderr || '' } }
  }


// ───────────────────────── ① 启动器 ─────────────────────────
section('① 启动器 serve.mjs')
{
  const base = await freePort()
  const a = await startServer({ root: EXAMPLE, port: base, title: '示例', game: 'example' })
  check('首选端口直接可用', a.port === base && a.shifted === false, `port=${a.port} shifted=${a.shifted}`)
  const h = JSON.parse((await get(a.origin, '/healthz')).body)
  check('/healthz 带项目指纹（project / port / pid / version）',
    h.ok === true && h.project === 'example' && h.port === base && h.pid === process.pid && /^\d+\.\d+\.\d+$/.test(h.version), JSON.stringify(h))
  const shell = await get(a.origin, '/_kit/preview-kit/dev.html')
  check('/_kit/preview-kit/dev.html 可取', shell.status === 200 && /text\/html/.test(shell.type) && /id="frame"/.test(shell.body), `${shell.status}`)
  check('/game-dev.html 与 /config/game.json 可取',
    (await get(a.origin, '/game-dev.html')).status === 200 && JSON.parse((await get(a.origin, '/config/game.json')).body).ball.radius === 24, '')
  check('/favicon.ico → 204', (await get(a.origin, '/favicon.ico')).status === 204, '')
  check('越径 /_kit/../README.md → 403', (await get(a.origin, '/_kit/%2e%2e/README.md')).status === 403, '')
  check('越径 /../preview-kit/serve.mjs → 403（含反斜杠写法）',
    (await get(a.origin, '/%2e%2e/preview-kit/serve.mjs')).status === 403 && (await get(a.origin, '/..%5cpreview-kit%5cserve.mjs')).status === 403, '')
  check('畸形 URL → 400，之后服务仍在', (await get(a.origin, '/%E0%A4%A')).status === 400 && (await get(a.origin, '/healthz')).status === 200, '')
  check('不存在的文件 → 404', (await get(a.origin, '/nope.js')).status === 404, '')
  const b = await startServer({ root: EXAMPLE, port: base })
  check(`同端口再起一个 → 顺延到 ${base + 1}`, b.shifted === true && b.port === base + 1, `port=${b.port} shifted=${b.shifted}`)
  check('顺延实例 /healthz 里的 port 是实际端口', JSON.parse((await get(b.origin, '/healthz')).body).port === base + 1, '')
  const zero = await startServer({ root: EXAMPLE, port: 0 })
  check('--port 0 → 系统随机分配，不算顺延', zero.port > 0 && zero.shifted === false, `port=${zero.port} shifted=${zero.shifted}`)
  let threw = null
  try { await startServer({ root: path.join(KIT_ROOT, 'docs'), port: 0 }) } catch (e) { threw = e }
  check('根目录没有 game-dev.html → 明确报错', !!threw && /game-dev\.html/.test(threw.message), String(threw && threw.message))
  await Promise.all([a, b, zero].map(s => s.close()))
}

// ───────────────────────── ①b 一键开发 startDev 与拼接式入口 ─────────────────────────
section('①b 一键开发 startDev 与拼接式入口')
// 夹具没有 game-dev.html，index.html 是「构建产物」：入口由 entryTransform 现拼（工具类项目的接法，如 hamassistant）
const asDevEntry = html => {
  const out = html.replace('<script src="./js/bundle.js"></script>',
    '<script src="/_kit/preview-kit/profiles.js"></script><script src="./js/bundle-dev.js"></script>')
  return out === html ? '' : out
}
{
  fs.rmSync(path.join(FIXTURE_ENTRY, 'built.txt'), { force: true }) // 上次跑到一半留下的不算数
  const d = await startDev({ root: EXAMPLE, port: 0, open: false })
  const h = JSON.parse((await get(d.origin, '/healthz')).body)
  check('startDev：服务起来，/healthz 报项目名', h.ok && h.project === 'example', JSON.stringify(h))
  check('没有 build.mjs 就不跑构建；返回值带 stop()', typeof d.stop === 'function' && !fs.existsSync(path.join(EXAMPLE, 'built.txt')), '')
  await d.stop()
  check('stop() 后端口释放', await new Promise(r => { const q = http.request({ host: '127.0.0.1', port: d.port, path: '/healthz' }, () => r(false)); q.on('error', () => r(true)); q.end() }), `端口 ${d.port} 还在`)

  const dev = await startDev({ root: FIXTURE_ENTRY, port: 0, open: false, entryTransform: asDevEntry })
  check('默认先跑一次 node build.mjs（夹具写出 built.txt）', fs.existsSync(path.join(FIXTURE_ENTRY, 'built.txt')), '')
  const entry = await get(dev.origin, '/game-dev.html')
  check('入口是现拼的开发页：预览台脚本进来了，release 引用换掉了',
    entry.status === 200 && /text\/html/.test(entry.type) && /preview-kit\/profiles\.js/.test(entry.body) && /bundle-dev\.js/.test(entry.body) && !/bundle\.js"/.test(entry.body), `${entry.status} ${entry.body.slice(0, 80)}`)
  check('/ 与 /game-dev.html 是同一个现拼入口', (await get(dev.origin, '/')).body === entry.body, '')
  check('其它文件照常静态服务', (await get(dev.origin, '/js/bundle.js')).status === 200, '')
  await dev.stop()
  fs.rmSync(path.join(FIXTURE_ENTRY, 'built.txt'), { force: true })
  const dev2 = await startDev({ root: FIXTURE_ENTRY, port: 0, open: false, build: false, entryTransform: asDevEntry })
  check('build: false 时不跑构建', !fs.existsSync(path.join(FIXTURE_ENTRY, 'built.txt')), '')
  await dev2.stop()

  const s1 = await startServer({ root: FIXTURE_ENTRY, port: 0, entryTransform: () => '' })
  check('改写没命中（返回空串）→ 500', (await get(s1.origin, '/game-dev.html')).status === 500, '')
  await s1.close()
  const s2 = await startServer({ root: FIXTURE_ENTRY, port: 0, entryTransform: () => { throw new Error('boom') } })
  check('改写抛异常 → 500，带原因', (await get(s2.origin, '/game-dev.html')).status === 500 && /boom/.test((await get(s2.origin, '/game-dev.html')).body), '')
  await s2.close()
  fs.mkdirSync(path.join(FIXTURE_ENTRY, 'noindex'), { recursive: true })
  const s3 = await startServer({ root: path.join(FIXTURE_ENTRY, 'noindex'), port: 0, entryTransform: asDevEntry })
  check('index.html 不存在 → 404', (await get(s3.origin, '/game-dev.html')).status === 404, '')
  await s3.close()
}

// ───────────────────────── ② 壳 + 示例项目 ─────────────────────────
section('② 壳 + example：档位与就绪')
const pv = await launch({ root: EXAMPLE })
try {
  // 打开后第一件事就是点击，中间不放任何调用。示例的按钮在首帧绘制时才登记——
  // 点得到，才说明「就绪」真的包含「页面已画出首帧」。
  // 按钮中心 = 屏宽 / 2，屏高 − home 条 − 12 − 22。默认档是 iPhone X（375×812，home 条 34）
  await pv.tap(187.5, 744)
  const stFirst = await pv.status() // 紧挨着点击读
  check('打开后立刻点击能打到按钮（就绪 = 页面已画出首帧），日志立刻可读',
    stFirst.ok && stFirst.logCounts.error === 1, JSON.stringify({ problems: stFirst.problems, logCounts: stFirst.logCounts }))

  const st0 = await pv.status()
  check('status.ok，回读视口 = 默认档 iPhone X 375×812@3',
    st0.ok && st0.actual.viewport.w === 375 && st0.actual.viewport.h === 812 && st0.actual.viewport.dpr === 3, JSON.stringify(st0.problems))
  check('回读的档位期望值：safeTop 96 / safeBottom 34', st0.expected.safeTop === 96 && st0.expected.safeBottom === 34, JSON.stringify(st0.expected))
  const list = await pv.profiles()
  // 后面要点的按钮中心随档位的屏高变：从档位数据算，不写死、也不为读坐标多发一次请求
  const pointOf = id => { const p = list.find(x => x.id === id); return { x: p.w / 2, y: p.h - p.safeBottom - 34 } }
  const st14 = await pv.profile('iphone-14')
  check('切 iPhone 14 → ok，回读 390×844@3', st14.ok && st14.actual.viewport.w === 390 && st14.actual.viewport.h === 844, JSON.stringify(st14.problems))
  const stC = await pv.custom({ w: 360, h: 640, dpr: 2, statusBar: 24, menuBottom: 68, safeBottom: 0 })
  check('自定义档 360×640@2 → ok', stC.ok && stC.actual.viewport.w === 360 && stC.actual.viewport.h === 640 && stC.actual.viewport.dpr === 2, JSON.stringify(stC.problems))
  // ok=false 的判定也要验：让页面的探针谎报视口与安全区，壳应当逐项指出对不上
  await pv.evaluate(() => { window.__DEV_INFO.actual = () => ({ viewport: { w: 1, h: 1, dpr: 1 }, layout: { safeTop: 1, safeBottom: 2 }, sysInfo: null }) })
  const stBad = await pv.status()
  check('回读值与档位对不上时 ok=false，并逐项指出（视口 / DPR / safeTop / safeBottom）',
    stBad.ok === false && stBad.problems.length === 4 && stBad.problems.every(p => /≠/.test(p)), JSON.stringify(stBad.problems))
  await pv.reload()
  let err = null
  try { await pv.profile('nope') } catch (e) { err = e }
  check('不存在的档位 → 报错并列出可用档位', !!err && /iphone-14/.test(String(err)), String(err))
  check('档位库 9 档，顺序固定（默认档取第 3 个）',
    list.length === 9 && list.map(p => p.id).join() === 'android-small,iphone-classic,iphone-x,iphone-xr,android-main,android-tall,iphone-14,android-20x9,phone-413x903',
    list.map(p => p.id).join())

  section('② 壳 + example：输入与触摸模拟')
  // 每次点击之后紧挨着读日志，中间不放别的调用：日志是同步送达的，异步投递的回归要在这里变红
  await pv.profile('iphone-x')
  let p = pointOf('iphone-x')
  await pv.tap(p.x, p.y) // 切档返回后不加任何等待，立刻点
  let stTap = await pv.status()
  let input = await pv.evaluate(() => window.__example.input)
  check('切档后立刻点击能打到按钮（首帧已绘制），页面走鼠标路径',
    input.mouse === 1 && input.touch === 0 && stTap.logCounts.error === 1, JSON.stringify({ input, logCounts: stTap.logCounts }))
  check('点击后立刻读日志就有那条 error（同步送达）', stTap.logCounts.error === 1, JSON.stringify(stTap.logCounts))
  const t = await pv.touch(true)
  check('触摸模拟开 → ok 且页面确认', t.ok === true && t.actual === true, JSON.stringify(t))
  await pv.tap(p.x, p.y)
  const stTouch = await pv.status()
  input = await pv.evaluate(() => window.__example.input)
  check('开着时同一次点击到达页面的是 touch 事件，鼠标事件被拦下，按钮照样按得到',
    input.touch === 1 && input.mouse === 1 && stTouch.logCounts.error === 2, JSON.stringify({ input, logCounts: stTouch.logCounts }))
  const off = await pv.touch(false)
  await pv.tap(p.x, p.y)
  input = await pv.evaluate(() => window.__example.input)
  check('关掉后恢复鼠标路径', off.actual === false && input.mouse === 2 && input.touch === 1, JSON.stringify(input))
  const [r1, r2] = await Promise.all([pv.call('toPagePoint', 0, 0), pv.page.evaluate(() => { const r = document.getElementById('frame').getBoundingClientRect(); return { x: r.left, y: r.top } })])
  check('坐标换算：页面 (0,0) 落在手机画面左上角', Math.abs(r1.x - r2.x) < 0.01 && Math.abs(r1.y - r2.y) < 0.01, JSON.stringify({ r1, r2 }))

  section('② 壳 + example：日志与自动检出')
  const logs = await pv.logs()
  check('日志带 level / text / t，含那条 error', logs.some(l => l.level === 'error' && /undefinedHandler/.test(l.text)) && logs.every(l => 'level' in l && 'text' in l && 't' in l), JSON.stringify(logs.map(l => l.level)))
  check('logs({ from }) 只取新增的', (await pv.logs({ from: logs.length - 1 })).length === 1, '')
  check('clearLogs → 空', (await pv.clearLogs()) === 0 && (await pv.logs()).length === 0, '')
  check('示例项目没有真机风险', (await pv.risks()).length === 0, JSON.stringify(await pv.risks()))
  await pv.evaluate(() => { new window.Audio() }) // 桌面上能响、真机上不出声的写法
  let risks = await pv.risks()
  check('页面用了 new Audio() → 报出 audio 风险', risks.some(r => r.id === 'audio' && /decodeAudioData/.test(r.text)), JSON.stringify(risks))
  const sub = await pv.evaluate(() => { const A = window.Audio; class X extends A {}; const x = new X(); return { isX: x instanceof X, tag: x.tagName } })
  check('探针替换 Audio 后，子类的实例仍属于子类，直接 new 也照常得到 audio 元素', sub.isX === true && sub.tag === 'AUDIO', JSON.stringify(sub))
  check('自动检出也在「真机」tab 的徽标上计数', /badge warn">1</.test(await pv.page.evaluate(() => document.getElementById('tab-device').innerHTML)), '')
  await pv.clearLogs()
  await pv.evaluate(() => { for (let i = 0; i < 100; i++) console.log('flood ' + i) })
  const flood = await pv.logs()
  check('log 限流：一秒内 100 条 log 只转发 30 条，外加一条提示', flood.filter(l => /^flood /.test(l.text)).length === 30 && flood.filter(l => /log 过密/.test(l.text)).length === 1, String(flood.length))
  await pv.reload()
  check('重载后日志与自动检出从零开始', (await pv.logs()).length === 1 && (await pv.risks()).length === 0, JSON.stringify(await pv.logs()))

  section('② 壳 + example：调参与数值面板')
  const set = await pv.set('speed', 6)
  check('set(speed, 6) → applied，回读的声明里 value = 6', set.applied === true && set.state.params.find(p => p.key === 'speed').value === 6, JSON.stringify(set))
  check('set 一个没声明的参数 → applied=false', (await pv.set('nope', 1)).applied === false, '')
  const cfg = await pv.config()
  check('config：文件清单 / 摘要 / 全量行', JSON.stringify(cfg.files) === '["game"]' && cfg.summary.length === 3 && cfg.rows.length === 4 && cfg.error === null, JSON.stringify(cfg.summary))
  check('摘要读的是配置文件，不随临时调参变（文件里 speed 仍是 3）', cfg.summary.find(e => e.label === '弹跳速度').text === '3', JSON.stringify(cfg.summary))
  check('search("radius") → 1 行', (await pv.search('radius')).length === 1, '')

  section('② 壳 + example：真机核对清单')
  const cl0 = await pv.checklist()
  await pv.resetChecklist()
  check('清单 11 项，初始未勾', cl0.total === 11 && (await pv.checklist()).done === 0, `total=${cl0.total}`)
  const cl1 = await pv.check('input')
  check('check(input) → 1/11', cl1.done === 1 && cl1.items.find(i => i.id === 'input').done === true, `done=${cl1.done}`)
  let cerr = null
  try { await pv.check('nope') } catch (e) { cerr = e }
  check('check 不存在的项 → 报错', !!cerr, '')
  const text = await pv.checklistText()
  check('汇报文本：首行计数，已勾的带 ☑', /^真机核对 1\/11（/.test(text) && /☑ 玩法按钮/.test(text) && /☐ 每个弹窗/.test(text), text.split('\n')[0])
  check('resetChecklist → 0/11', (await pv.resetChecklist()).done === 0, '')

  section('② 壳 + example：截图 / 矩阵 / FPS / 清存档 / 面板')
  const shot = await pv.shot(path.join(OUT, 'shot.png'))
  check('shot：原始分辨率 PNG（375×812@3 → 1125×2436）', shot.kind === 'canvas' && shot.width === 1125 && shot.height === 2436 && exists(shot.path), JSON.stringify(shot))
  const cap = await pv.capture()
  check('capture：不给文件时返回 dataUrl', /^data:image\/png;base64,/.test(cap.dataUrl), '')
  const mx = await pv.matrix(['iphone-14', 'android-20x9'], path.join(OUT, 'matrix'))
  check('matrix：逐档切过去截图并带回读',
    mx.length === 2 && mx.every(m => m.ok) && mx[0].width === 1170 && mx[1].width === 1236 && mx[1].height === 2745, JSON.stringify(mx))
  const f = await pv.fps(800)
  check('fps：采样到帧', f.frames > 10 && f.fps > 0 && f.ms >= 800 && f.timedOut === false, JSON.stringify(f))
  // 页面不出帧（标签页在后台）时 rAF 不触发：采样必须到点返回，不能让调用方一直等
  await pv.page.evaluate(() => { window.__rafOrig = window.requestAnimationFrame; window.requestAnimationFrame = function () { return 0 } })
  const tFps = Date.now()
  const stalled = await pv.fps(300)
  await pv.page.evaluate(() => { window.requestAnimationFrame = window.__rafOrig })
  check('页面不出帧时 fps() 到点返回并标 timedOut', stalled.timedOut === true && stalled.frames === 0 && Date.now() - tFps < 6000, JSON.stringify(stalled))
  let openErr = null
  try { await open('http://127.0.0.1:1') } catch (e) { openErr = e }
  check('连不上的地址：open() 报错返回，不挂住', !!openErr, String(openErr).slice(0, 120))
  const shellShot = await pv.shellShot(path.join(OUT, 'shell.png'))
  check('shellShot：整壳 1280×1000', shellShot.width === 1280 && shellShot.height === 1000 && exists(shellShot.path), JSON.stringify(shellShot))
  const frameShot = await pv.frameShot(path.join(OUT, 'frame.png'))
  const stNow = await pv.status()
  check('frameShot：手机画面按当前缩放（宽高 = 档位尺寸 × 缩放）',
    Math.abs(frameShot.width - stNow.frame.w * stNow.scale) <= 1 && Math.abs(frameShot.height - stNow.frame.h * stNow.scale) <= 1,
    JSON.stringify({ frameShot, frame: stNow.frame, scale: stNow.scale }))
  await pv.evaluate(() => localStorage.setItem('selftest_key', '1'))
  const cleared = await pv.clearStorage()
  const kept = await pv.evaluate(() => ({ gone: localStorage.getItem('selftest_key') === null, profile: localStorage.getItem('__dev_profile') !== null }))
  check('clearStorage：清掉页面存档，保留壳的档位设置', cleared.removed >= 1 && cleared.ok && kept.gone && kept.profile, JSON.stringify({ removed: cleared.removed, kept }))
  const tabs = await pv.page.evaluate(() => Array.from(document.querySelectorAll('#tabs button')).map(b => b.textContent))
  check('右侧四个 tab：调参 / 数值 / 真机 / 日志（置灰的素材 / 关卡 / 经济已移除）', tabs.join() === '调参,数值,真机,日志', tabs.join())
  check('setTab 切换生效', (await pv.setTab('log')) === 'log' && await pv.page.evaluate(() => !document.getElementById('panel-log').hidden && document.getElementById('panel-tuning').hidden), '')
  check('壳页面自己没有抛过错误（页面的报错走 logs()，不混进来）', (await pv.shellErrors()).length === 0, JSON.stringify(await pv.shellErrors()))

  section('② 自动检出的夹具：只监听鼠标的页面')
  const fx = await launch({ root: FIXTURE_MOUSE_ONLY })
  try {
    const fr = await fx.risks()
    check('只注册了 mousedown → 报出 input 风险，并说明真机上会点不动', fr.length === 1 && fr[0].id === 'input' && /点不动/.test(fr[0].text), JSON.stringify(fr))
    const early = await fx.reload()
    const snap = await fx.call('risks') // 不等结论直接读壳里的快照：重载后要等 3 秒宽限期满才会再报
    check('重载后 3 秒宽限期内快照为空，status 里 riskGraceOver 为 false', early.ok && snap.length === 0 && early.riskGraceOver === false, JSON.stringify({ snap, grace: early.riskGraceOver }))
    const late = await fx.risks()
    check('驱动库 risks() 等到预览台收到宽限期结束的通知，再给结论', late.length === 1 && (await fx.status()).riskGraceOver === true, JSON.stringify(late))
    // 观察者污染测量：Playwright 驱动页面时会注入自己的一整套输入监听（含 touchstart）。照它的做法手动注入一遍，
    // 「只监听鼠标」的结论不能因此翻转，也不能把已经报出的风险撤回
    await fx.evaluate(() => {
      const noop = () => {}
      window.addEventListener('__playwright_global_listeners_check__', noop)
      for (const t of ['mousemove', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click']) window.addEventListener(t, noop)
    })
    await fx.page.waitForTimeout(600) // 探针在监听注册后 250ms 会重判一次
    const afterInject = await fx.call('risks')
    check('驱动工具自己注入的触摸监听不算数：结论不被翻转、不被撤回', afterInject.length === 1 && afterInject[0].id === 'input', JSON.stringify(afterInject))
    // 页面自己补上触摸监听后，风险应当撤销
    await fx.evaluate(() => { document.getElementById('gameCanvas').addEventListener('touchstart', function () {}) })
    await fx.page.waitForTimeout(600)
    check('页面自己注册了触摸监听 → 风险撤销', (await fx.call('risks')).length === 0, JSON.stringify(await fx.call('risks')))
  } finally { await fx.close() }

  section('③ 命令行')
  // 必须异步起子进程：同步方式会堵住本进程的事件循环，上面 launch() 起的预览服务就停止响应了
  const ok = await cli('status', '--origin', pv.origin)
  check('status --origin：退出码 0，JSON 里 ok=true，项目名取自 /healthz', ok.status === 0 && JSON.parse(ok.stdout).ok === true && JSON.parse(ok.stdout).game === 'example', ok.stderr.slice(0, 200))
  const shotCli = await cli('shot', '--origin', pv.origin, '--profile', 'iphone-14', '--wait', 'window.__example && window.__example.frames() > 0', '--out', path.join(OUT, 'cli-shot.png'))
  const shotJson = shotCli.status === 0 ? JSON.parse(shotCli.stdout) : {}
  check('shot --profile --wait --out：按档位出图', shotCli.status === 0 && shotJson.width === 1170 && exists(shotJson.path), shotCli.stderr.slice(0, 200))
  const bad = await cli('profile', 'nope', '--origin', pv.origin)
  check('不存在的档位：退出码 2，错误进 stderr', bad.status === 2 && /没有这个档位/.test(bad.stderr), `status=${bad.status} ${bad.stderr.slice(0, 120)}`)
  const setCli = await cli('set', 'speed', '6.0', '--origin', pv.origin)
  const setJson = setCli.status === 0 ? JSON.parse(setCli.stdout) : {}
  check('set speed 6.0：按数字 6 传给页面并生效', setCli.status === 0 && setJson.value === 6 && setJson.applied === true, setCli.stdout.slice(0, 160))
  // 防漂移：--help 头注里列的命令，和 switch 里实现的命令，必须一一对应（命令之间用「 | 」分隔；on|off 这种不带空格的不算）
  const cliSrc = fs.readFileSync(path.join(HERE, 'cli.mjs'), 'utf8')
  const listed = new Set()
  for (const line of cliSrc.slice(cliSrc.indexOf('// 能力：'), cliSrc.indexOf('// 截图类命令的三个可选项')).split('\n')) {
    for (const seg of line.replace(/^\/\/\s*/, '').split(' | ')) {
      const word = seg.trim().split(/\s/)[0]
      if (/^[a-z][a-z-]*$/.test(word)) listed.add(word)
    }
  }
  const implemented = new Set([...cliSrc.matchAll(/case '([a-z-]+)':/g)].map(m => m[1]))
  const missing = [...listed].filter(c => !implemented.has(c)).concat([...implemented].filter(c => !listed.has(c)))
  check('--help 列出的命令与实际实现一一对应', listed.size > 10 && missing.length === 0, `不一致：${missing.join(' / ') || '无'}（列 ${listed.size} 个，实现 ${implemented.size} 个）`)
  const run = await cli('run', '--origin', pv.origin, '--steps', JSON.stringify([['profile', 'iphone-x'], ['touch', true], ['tap', 187, 744], ['logs']]))
  const runJson = run.status === 0 ? JSON.parse(run.stdout) : []
  check('run --steps：多步一次做完，点击后立刻读日志就有 error',
    run.status === 0 && runJson[3].result.some(l => l.level === 'error'), run.stderr.slice(0, 200))
  const help = await cli('--help')
  check('--help 输出能力清单', help.status === 0 && /matrix/.test(help.stdout) && /checklist/.test(help.stdout), '')
} finally {
  await pv.close()
}


// ───────────────────── ④ 片场入口（entry）与 stage 能力 ─────────────────────
// 覆盖 2026-12-01 新增的能力：iframe 入口可配（默认 game-dev.html）、无探针页面的就绪兜底、
// 以及页面上挂 window.__stage 时的四项读数。夹具是 example/stage.html（不引 inject.js）。
section('④ 片场入口与 stage 能力')
{
  // ① 启动器：entry 落进 healthz、shellUrl、返回值
  const sp = await freePort()
  const sv = await startServer({ root: EXAMPLE, port: sp, title: '示例', game: 'example', entry: 'stage.html' })
  const hz = JSON.parse((await get(sv.origin, '/healthz')).body)
  check('entry 进 /healthz', hz.entry === 'stage.html', JSON.stringify(hz.entry))
  check('entry 进 shellUrl', sv.shellUrl.indexOf('entry=stage.html') >= 0, sv.shellUrl)
  check('entry 进返回值', sv.entry === 'stage.html', String(sv.entry))
  check('入口文件不存在时明确报错（带上入口名）', await (async () => {
    try { await startServer({ root: EXAMPLE, port: 0, entry: 'nope.html' }); return false } catch (e) { return e.message.indexOf('nope.html') >= 0 }
  })(), '')
  await sv.close()

  // ② 默认值不变：不给 entry 仍是 game-dev.html（不能破坏既有项目）
  const dsp = await freePort()
  const dsv = await startServer({ root: EXAMPLE, port: dsp })
  check('不给 entry 时默认 game-dev.html', dsv.entry === 'game-dev.html', String(dsv.entry))
  await dsv.close()

  // ③ 驱动 + 壳：entry 指向片场页
  const pv2 = await launch({ root: EXAMPLE, entry: 'stage.html' })
  try {
    const st = await pv2.status()
    check('壳的 entry 是 stage.html', st.entry === '/stage.html', String(st.entry))
    // 🔴 页面没引 inject.js → 没有 __DEV_INFO。这时 status 不能判失败，改为比 iframe 实际视口
    check('无探针页面 status.ok（只比视口与 DPR）', st.ok === true && st.actual === null, JSON.stringify(st.problems))
    check('驱动能定位 iframe（正则按 entry 生成，不写死 game-dev.html）', pv2.entry() === '/stage.html', pv2.entry())

    const s1 = await pv2.stage()
    check('stage() 读到 window.__stage', s1.ok === true && !!s1.read, JSON.stringify({ ok: s1.ok, errors: s1.errors }))
    const list = await pv2.stageList()
    check('stageList() 报出 4 个演出件', list.clips.length === 4, JSON.stringify(list.clips.map(c => c.id)))

    const sel = await pv2.stageSelect('rig:attack')
    check('stageSelect() 切到 rig:attack', sel.read.clip === 'rig:attack' && sel.read.kind === 'rig', JSON.stringify(sel.read.clip))

    const t1 = await pv2.stageTick(0.73)
    const t2 = await pv2.stageTick(0.73)
    check('stageTick() 定位且同一时刻可重放',
      t1.read.t === 0.73 && JSON.stringify(t1.read.probe) === JSON.stringify(t2.read.probe),
      JSON.stringify({ t: t1.read.t, det: JSON.stringify(t1.read.probe) === JSON.stringify(t2.read.probe) }))

    // 切档：无探针页面也要能等到就绪，并按新视口重排
    const before = await pv2.stage()
    const prof2 = await pv2.profile('iphone-14')
    await pv2.wait(() => window.__stage && window.__stage.ready)
    const after = await pv2.stage()
    check('无探针页面切档后壳侧 ok', prof2.ok === true, JSON.stringify(prof2.problems))
    check('切档后页面按新视口重排',
      after.read.viewport.w === 390 && before.read.viewport.w === 375,
      JSON.stringify({ before: before.read.viewport.w, after: after.read.viewport.w }))

    // ④ 拍图：片场页也要能出原始分辨率 PNG
    const shot = await pv2.shot(path.join(OUT, 'stage-shot.png'))
    check('片场页可截图，尺寸 = 当前档位', shot.width === 390 && shot.height === 844, shot.width + '×' + shot.height)
  } finally { await pv2.close() }

  // ⑤ 不是片场页时给明确错误（不能静默返回 undefined）
  const pv3 = await launch({ root: EXAMPLE })
  try {
    let msg = ''
    try { await pv3.stage() } catch (e) { msg = e.message }
    check('非片场页调 stage() 报明确原因', /没有 window.__stage/.test(msg), msg.slice(0, 120))
  } finally { await pv3.close() }

  // ⑥ 命令行：--entry + stage 命令
  const cliStage = await cli('stage-tick', '0.5', '--root', EXAMPLE, '--entry', 'stage.html')
  const cs = cliStage.status === 0 ? JSON.parse(cliStage.stdout) : {}
  check('cli stage-tick --entry：退出码 0，读到 t=0.5', cliStage.status === 0 && cs.read && cs.read.t === 0.5, cliStage.stderr.slice(0, 160))
  const cliList = await cli('stage-list', '--root', EXAMPLE, '--entry', 'stage.html')
  const cl = cliList.status === 0 ? JSON.parse(cliList.stdout) : {}
  check('cli stage-list：列出 4 个演出件', cliList.status === 0 && cl.clips && cl.clips.length === 4, cliList.stderr.slice(0, 160))
}

console.log(`\n===== selftest：${pass} 通过 / ${fail} 失败 =====`)
process.exit(fail > 0 ? 1 : 0)
