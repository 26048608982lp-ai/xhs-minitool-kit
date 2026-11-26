// _pw.mjs — drive / cli / selftest 共用的 Playwright 加载器（路径无关）
// Playwright 包的查找顺序：
//   ① 环境变量 PLAYWRIGHT_MODULE（包目录的绝对路径，或包名）
//   ② 本目录 local.config.mjs（本机配置，不入仓；样例见 local.config.example.mjs）
//   ③ 本仓 node_modules 里的 playwright / playwright-core
//   ④ 全局 npm 目录（npm root -g）下的 playwright / playwright-core
// 浏览器：PLAYWRIGHT_CHROME 或 local.config.mjs 的 chrome（可执行文件绝对路径）→ 系统 Chrome → Playwright 自带的 Chromium
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LOCAL_CONFIG = path.join(HERE, 'local.config.mjs')
let resolved = null

async function readLocalConfig() {
  if (!fs.existsSync(LOCAL_CONFIG)) return {}
  try { return (await import(pathToFileURL(LOCAL_CONFIG).href)).default || {} } catch { return {} }
}

function globalCandidates() {
  try {
    const root = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return [path.join(root, 'playwright'), path.join(root, 'playwright-core')]
  } catch { return [] }
}

/** 取到 { chromium, chrome }：chromium 是 Playwright 的浏览器对象，chrome 是指定的可执行文件（没指定则 null） */
export async function resolvePlaywright() {
  if (resolved) return resolved
  const require = createRequire(import.meta.url)
  const local = await readLocalConfig()
  const chrome = process.env.PLAYWRIGHT_CHROME || local.chrome || null
  const candidates = [process.env.PLAYWRIGHT_MODULE, local.playwright, 'playwright', 'playwright-core', ...globalCandidates()]
  for (const spec of candidates) {
    if (!spec) continue
    try {
      const mod = require(spec)
      const pw = mod && mod.chromium ? mod : mod && mod.default && mod.default.chromium ? mod.default : null
      if (pw) { resolved = { chromium: pw.chromium, chrome }; return resolved }
    } catch { /* 换下一个候选 */ }
  }
  throw new Error([
    '找不到 Playwright。任选一种：',
    '  · 在本仓执行 npm i -D playwright（随后 npx playwright install chromium）',
    '  · 复制 preview-kit/local.config.example.mjs 为 local.config.mjs，填上已有的 playwright 包目录',
    '  · 设环境变量 PLAYWRIGHT_MODULE=<playwright 包目录>'
  ].join('\n'))
}

/** 起一个无头 Chromium。指定了可执行文件就只用它（起不来直接报错，不悄悄换浏览器）；否则先试系统 Chrome，再退回自带的 */
export async function launchBrowser(opts = {}) {
  const { chromium, chrome } = await resolvePlaywright()
  const headless = opts.headless !== false
  const attempts = chrome ? [{ executablePath: chrome }] : [{ channel: 'chrome' }, {}]
  let lastErr = null
  for (const extra of attempts) {
    try { return await chromium.launch({ headless, ...extra }) } catch (e) { lastErr = e }
  }
  const why = lastErr && String(lastErr.message).split('\n')[0]
  throw new Error('起不了浏览器' + (why ? '：' + why : '') +
    '\n  装系统 Chrome，或执行 npx playwright install chromium，或用 PLAYWRIGHT_CHROME 指定可执行文件')
}
