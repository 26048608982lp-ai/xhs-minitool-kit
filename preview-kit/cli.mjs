// cli.mjs — preview-kit 命令行：一条命令调用一项预览壳的能力，结果输出 JSON（给人和 AI 的一次性调用）。
// 能力对应 drive.mjs 的方法（多词方法名在这里写成短横线小写，如 clearStorage → clear-storage）；结果里 ok 为 false 时退出码为 1，出错为 2。
// 用法：node preview-kit/cli.mjs <能力> [参数] (--origin <预览服务地址> | --root <项目目录>)
//   连已在跑的服务用 --origin（项目 node dev.mjs 后终端里打印的地址）；用 --root 则临时起一个，命令结束即关。
// 能力：
//   health | status | profiles | profile <档位id>
//   shot [--out 文件] [--profile 档位id] [--wait 表达式] [--settle 毫秒]   页面画面，原始分辨率；不给 --out 存到当前目录
//   frame-shot --out 文件 | shell-shot --out 文件                        壳里看到的手机画面 | 整个预览壳
//   reload | clear-storage | fps [--ms 2000] | touch on|off
//   params | set <参数> <值> | difficulty <档> | restart      调参桥
//   config | search <关键词>                                  数值面板
//   logs [--from 条数] | risks                                  页面日志 | 自动检出的真机风险
//   checklist | check <项id> [on|off] | reset-checklist | checklist-text   真机核对清单
//   tap <x> <y> [--wait 表达式]                                按游戏坐标点击
//   matrix --profiles a,b,c [--out 目录] [--wait 表达式] [--settle 毫秒]   设备形状矩阵截图
//   run --steps '[["profile","iphone-14"],["shot","a.png"],["logs"]]'   一次做多步（方法名同 drive.mjs）
//   stage                                                片场读数（页面须挂 window.__stage）
//   stage-list | stage-select <id> | stage-tick <秒>      可演清单 | 切演出件 | 定位到时刻
//     片场页用 --root 起服务时加 --entry <路径>，如 --entry pilot/stage.html
// 截图类命令的三个可选项：--profile 先切档；--wait 是在游戏页面里求值的表达式，为真才算画面就绪（如
//   "window.__game && window.__game.ready"）；--settle 是就绪后再静置的毫秒数。切档 / 重载返回时页面只保证画出了第一帧，
//   要等素材加载完之类游戏自己的条件，用 --wait。
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { open, launch } from './drive.mjs'

// --help 输出本文件头注（能力清单只写在那里一处）
function usage() {
  const head = []
  for (const line of fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break
    head.push(line.replace(/^\/\/ ?/, ''))
  }
  return head.join('\n')
}

const num = (v, dflt) => (v === undefined ? dflt : Number(v))
const numOr = v => (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : v)

function command() {
  const { values: v, positionals: a } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: {
      origin: { type: 'string' }, root: { type: 'string' }, game: { type: 'string' }, title: { type: 'string' },
      out: { type: 'string' }, profile: { type: 'string' }, profiles: { type: 'string' }, ms: { type: 'string' },
      steps: { type: 'string' }, from: { type: 'string' }, settle: { type: 'string' }, wait: { type: 'string' },
      entry: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
    }
  })
  return { v, a }
}

async function main() {
  const { v, a } = command()
  if (v.help || !a.length) { console.log(usage()); return }
  const name = a[0]
  const pv = v.origin
    ? await open(v.origin, { game: v.game, title: v.title, entry: v.entry })
    : await launch({ root: v.root || '.', game: v.game, title: v.title, entry: v.entry })
  try {
    let result
    const shotFile = () => v.out || (pv.game + '-shot-' + Date.now() + '.png')
    // 截图和点击之前：等游戏自己的就绪条件（--wait），再静置（--settle）
    const awaitReady = async () => {
      if (v.wait) await pv.wait(v.wait, null, { timeout: 15000 })
      if (v.settle) await pv.page.waitForTimeout(Number(v.settle))
    }
    switch (name) {
      case 'health': result = await pv.health(); break
      case 'status': result = await pv.status(); break
      case 'profiles': result = await pv.profiles(); break
      case 'profile': result = await pv.profile(a[1]); break
      case 'shot':
        if (v.profile) await pv.profile(v.profile)
        await awaitReady()
        result = await pv.shot(shotFile()); break
      case 'frame-shot':
        if (v.profile) await pv.profile(v.profile)
        await awaitReady()
        result = await pv.frameShot(shotFile()); break
      case 'shell-shot':
        if (v.profile) await pv.profile(v.profile)
        await awaitReady()
        result = await pv.shellShot(shotFile()); break
      case 'reload': result = await pv.reload(); break
      case 'clear-storage': result = await pv.clearStorage(); break
      case 'fps': result = await pv.fps(num(v.ms, 2000)); break
      case 'touch': result = await pv.touch(a[1] === undefined ? true : a[1] === 'on' || a[1] === 'true'); break
      case 'params': result = await pv.params(); break
      case 'set': result = await pv.set(a[1], numOr(a[2])); break
      case 'difficulty': result = await pv.difficulty(a[1]); break
      case 'restart': result = await pv.restart(); break
      case 'stage': result = await pv.stage(); break
      case 'stage-list': result = await pv.stageList(); break
      case 'stage-select': result = await pv.stageSelect(a[1]); break
      case 'stage-tick': result = await pv.stageTick(numOr(a[1])); break
      case 'config': result = await pv.config(); break
      case 'search': result = await pv.search(a[1]); break
      case 'logs': result = await pv.logs(v.from ? { from: Number(v.from) } : {}); break
      case 'risks': result = await pv.risks(); break
      case 'checklist': result = await pv.checklist(); break
      case 'check': result = await pv.check(a[1], a[2] ? a[2] !== 'off' : true); break
      case 'reset-checklist': result = await pv.resetChecklist(); break
      case 'checklist-text': result = await pv.checklistText(); break
      case 'tap': await awaitReady(); result = await pv.tap(Number(a[1]), Number(a[2])); break
      case 'matrix': {
        const ids = (v.profiles || '').split(',').map(s => s.trim()).filter(Boolean)
        if (!ids.length) throw new Error('matrix 需要 --profiles，例如 --profiles iphone-x,iphone-14,android-20x9')
        result = await pv.matrix(ids, v.out || '.', { ready: v.wait || null, settleMs: num(v.settle, 0) })
        break
      }
      case 'run': {
        if (!v.steps) throw new Error('run 需要 --steps（JSON 数组，每项是 [方法名, 参数…]）')
        const out = []
        for (const step of JSON.parse(v.steps)) {
          const [method, ...args] = step
          if (typeof pv[method] !== 'function') throw new Error('drive.mjs 没有这个方法：' + method)
          out.push({ step, result: await pv[method](...args) })
        }
        result = out
        break
      }
      default: throw new Error('没有这个能力：' + name + '\n' + usage())
    }
    console.log(JSON.stringify(result, null, 2))
    const list = Array.isArray(result) ? result : [result]
    const bad = name === 'run'
      ? list.some(r => r.result && r.result.ok === false)
      : list.some(r => r && r.ok === false)
    if (bad) { console.error('[preview-kit] 有一步没能落到页面上（ok=false），见上面输出里的 problems'); process.exitCode = 1 }
  } finally {
    await pv.close()
  }
}

main().catch(err => {
  console.error('[preview-kit] ' + (err && err.message || err))
  process.exit(2)
})
