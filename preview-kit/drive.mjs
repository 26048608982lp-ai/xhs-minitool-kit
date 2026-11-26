// drive.mjs — preview-kit 驱动库：用无头浏览器打开预览壳，逐项调用壳的能力（window.PreviewKit）并回读实际值。
// 给验收脚本和 AI 用：壳的每项能力这里都有同名方法，返回值就是壳函数的返回值（可 JSON 化）。能力表见 README「AI 调用」。
// 用法：
//   import { open, launch } from '…/preview-kit/drive.mjs'   // 绝对路径在 Windows 上要写成 file:///D:/…
//   const pv = await open('http://127.0.0.1:8155')            // 连已在跑的预览服务（项目的 node dev.mjs）
//   const pv = await launch({ root: 'example' })              // 或自己起一个（serve.mjs），close() 时一并关掉
//   await pv.profile('iphone-14')                             // → { ok, profile, actual: { viewport, layout, … }, problems }
//   await pv.set('speed', 5); await pv.shot('a.png'); await pv.logs(); await pv.close()
// 约定：返回值里 ok 为 false 表示「壳没能把要求落到页面上」（视口与档位不符、浏览器不支持合成触摸、等待超时……）。
//       脚本要把它当失败处理，不能只看有没有抛异常。
import fs from 'node:fs'
import path from 'node:path'
import { launchBrowser } from './_pw.mjs'
import { startServer } from './serve.mjs'

async function fetchHealth(origin) {
  try {
    const res = await fetch(origin + '/healthz', { signal: AbortSignal.timeout(3000) })
    return res.ok ? await res.json() : null
  } catch { return null } // 项目用旧式 dev.mjs 起的服务没有 /healthz
}

function pngSize(file) {
  const buf = fs.readFileSync(file)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function writeDataUrl(dataUrl, file) {
  const out = path.resolve(file)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'))
  return out
}

// 就绪条件允许直接写表达式字符串（命令行的 --wait 传进来的是字符串）
const asPredicate = p => (typeof p === 'string' ? new Function('return (' + p + ')') : p)

/** 连上一个已在跑的预览服务。opts: { game?, title?, viewport?, deviceScaleFactor?, headless? } */
export async function open(origin, opts = {}) {
  origin = String(origin || '').replace(/\/+$/, '')
  if (!/^https?:\/\//.test(origin)) throw new Error('origin 要写成 http://127.0.0.1:端口 的形式，收到：' + origin)
  const browser = await launchBrowser(opts)
  const page = await browser.newPage({
    viewport: opts.viewport || { width: 1280, height: 1000 },
    deviceScaleFactor: opts.deviceScaleFactor || 1
  })
  // 只记壳页面自己的错误（页面里的错误走 logs()）：导航前在主框架挂探针，iframe 里不挂
  await page.addInitScript(() => {
    if (window.top !== window.self) return
    window.__shellErrors = []
    window.addEventListener('error', e => window.__shellErrors.push(String(e.message || e)))
    window.addEventListener('unhandledrejection', e => window.__shellErrors.push('未处理的 Promise 拒绝：' + String(e.reason)))
  })
  const shellErrors = () => page.evaluate(() => (window.__shellErrors || []).slice())
  const health = await fetchHealth(origin)
  const game = opts.game || (health && health.project) || 'app'
  const url = origin + '/_kit/preview-kit/dev.html?title=' + encodeURIComponent(opts.title || game) +
    '&game=' + encodeURIComponent(game)
  // 打开失败（导航超时、预览台脚本出错）就先把浏览器关掉再抛，不给调用方留一个关不掉的进程
  let alive = false, why = ''
  try {
    await page.goto(url, { waitUntil: 'load' })
    alive = await page.evaluate(() => typeof window.PreviewKit === 'object' && !!window.PreviewKit)
    if (!alive) why = (await shellErrors()).join('\n  ')
  } catch (e) {
    await browser.close().catch(() => {})
    throw e
  }
  if (!alive) {
    await browser.close().catch(() => {})
    throw new Error('预览壳没有加载出来（window.PreviewKit 不存在）：' + url + (why ? '\n  ' + why : ''))
  }
  const call = (method, ...args) => page.evaluate(({ method, args }) => window.PreviewKit[method](...args), { method, args })
  const frame = () => {
    const f = page.frames().find(x => /game-dev\.html/.test(x.url()))
    if (!f) throw new Error('壳里找不到游戏页面（iframe 的 /game-dev.html）')
    return f
  }
  const fileShot = async (method, file) => {
    const out = path.resolve(file)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    await method(out)
    return { path: out, ...pngSize(out) }
  }

  const pv = {
    origin, game, page, browser,
    /** 逃生口：壳新加了能力而这里还没包方法时，直接按名字调 */
    call,
    /** 壳页面自己抛出的错误（页面里的错误走 logs()） */
    shellErrors,

    health: () => fetchHealth(origin),
    ready: () => call('ready'),
    status: () => call('status'),
    profiles: () => call('profiles'),
    /** 切到某个档位（id，或 { w, h, dpr?, statusBar?, menuBottom?, safeBottom? } 自定义档），等页面重载后回读实际值 */
    profile: idOrSpec => call('setProfile', idOrSpec),
    custom: spec => call('setProfile', spec),
    reload: () => call('reload'),
    /** 页面画面（原始分辨率）。给 file 就落盘并只返回尺寸；不给 file 才返回 dataUrl */
    capture: () => call('capture'),
    async shot(file) {
      const cap = await call('capture')
      const res = { kind: cap.kind, width: cap.width, height: cap.height }
      if (file) return { ...res, path: writeDataUrl(cap.dataUrl, file) }
      return { ...res, dataUrl: cap.dataUrl }
    },
    /** 壳里看到的手机画面（含安全区红条，按当前缩放） */
    frameShot: file => fileShot(f => page.locator('#frame').screenshot({ path: f }), file),
    /** 整个预览壳（含右侧面板） */
    shellShot: file => fileShot(f => page.screenshot({ path: f }), file),
    clearStorage: () => call('clearStorage'),
    /** 采样 ms 毫秒：{ fps, frames, ms, worstMs, dropped }（一帧超过 25ms 算掉帧） */
    fps: (ms = 2000) => call('sampleFps', ms),
    /** 触摸模拟开关。开着时下面的 tap / drag / press 到达页面的是 touch 事件 */
    touch: on => call('setTouch', on),
    /** 页面声明的调参态（state.info 回执）；页面不接调参桥时为 null */
    params: () => call('getState'),
    /** 改一个调参参数并回读：applied 为 true 才是页面上真的生效了 */
    set: (key, value) => call('setParam', key, value),
    difficulty: d => call('setDifficulty', d),
    restart: () => call('restart'),
    config: () => call('getConfig'),
    search: q => call('searchConfig', q),
    /** 日志（本次加载以来）。from = 上次拿到的条数，只取之后新增的 */
    logs: (opts = {}) => call('logs').then(all => (opts && opts.from ? all.slice(opts.from) : all)),
    clearLogs: () => call('clearLogs'),
    /** 自动检出的真机风险。探针在页面加载 3 秒后才下结论（给「资产加载完才绑定输入」的页面留时间），这里等它下完再读 */
    risks: async () => {
      await frame().waitForFunction(() => !!(window.__DEV_INFO && window.__DEV_INFO.risksDone && window.__DEV_INFO.risksDone()), null, { timeout: 6000 }).catch(() => {})
      return call('risks')
    },
    checklist: () => call('checklist'),
    check: (id, on = true) => call('check', id, on),
    resetChecklist: () => call('resetChecklist'),
    checklistText: () => call('checklistText'),
    setTab: name => call('setTab', name),

    /** 在游戏页面里执行一段代码（Playwright 的 frame.evaluate） */
    evaluate: (fn, arg) => frame().evaluate(fn, arg),
    /** 等游戏页面里的条件成立（轮询，不用裸 sleep）。fn 可以是函数，也可以是表达式字符串（如 'window.__game && window.__game.ready'） */
    wait: (fn, arg, opts = {}) => frame().waitForFunction(asPredicate(fn), arg, { timeout: opts.timeout || 10000 }),

    // 输入：坐标用游戏页面的 CSS 像素，这里负责换算到被缩放过的壳页面坐标
    async tap(x, y) {
      const p = await call('toPagePoint', x, y)
      await page.mouse.click(p.x, p.y)
      return { x, y }
    },
    async move(x, y) {
      const p = await call('toPagePoint', x, y)
      await page.mouse.move(p.x, p.y)
      return { x, y }
    },
    async drag(x1, y1, x2, y2, opts = {}) {
      const a = await call('toPagePoint', x1, y1), b = await call('toPagePoint', x2, y2)
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
      await page.mouse.move(b.x, b.y, { steps: opts.steps || 10 })
      if (opts.holdMs) await page.waitForTimeout(opts.holdMs)
      await page.mouse.up()
      return { from: { x: x1, y: y1 }, to: { x: x2, y: y2 } }
    },
    async press(x, y, ms = 500) {
      const p = await call('toPagePoint', x, y)
      await page.mouse.move(p.x, p.y)
      await page.mouse.down()
      await page.waitForTimeout(ms)
      await page.mouse.up()
      return { x, y, ms }
    },

    /** 设备形状矩阵：逐档切过去截图，每档带回读值。ids 是档位数组，opts: { ready?, settleMs?, timeout? }
     *  ready 是在游戏页面里求值的函数，用来等画面稳定（如 () => window.__game && window.__game.ready） */
    async matrix(ids, dir = '.', opts = {}) {
      fs.mkdirSync(dir, { recursive: true })
      const out = []
      for (const id of ids) {
        const st = await call('setProfile', id)
        if (opts.ready) await frame().waitForFunction(asPredicate(opts.ready), null, { timeout: opts.timeout || 15000 }).catch(() => {})
        if (opts.settleMs) await page.waitForTimeout(opts.settleMs)
        const tag = typeof id === 'string' ? id : id.w + 'x' + id.h
        out.push({ id: tag, ...(await pv.shot(path.join(dir, game + '-' + tag + '.png'))), ok: st.ok, problems: st.problems })
      }
      return out
    },

    async close() { await browser.close() }
  }
  await call('ready')
  return pv
}

/** 自己起一个预览服务再连上去。opts 同 open()，另加 root（项目目录，必填）、port。close() 时服务一并关掉 */
export async function launch(opts = {}) {
  if (!opts.root) throw new Error('launch 需要传 root（项目目录）')
  const server = await startServer({ root: opts.root, port: opts.port, game: opts.game, title: opts.title })
  let pv
  try {
    pv = await open(server.origin, { ...opts, game: opts.game || server.project })
  } catch (e) {
    await server.close().catch(() => {}) // 连不上就关掉刚起的服务，否则进程会被它一直挂着
    throw e
  }
  const closeBrowser = pv.close
  pv.close = async () => { try { await closeBrowser() } finally { await server.close() } }
  return pv
}
