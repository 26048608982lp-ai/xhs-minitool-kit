# preview-kit — 小红书小工具本地预览台

> 在桌面浏览器里模拟小红书小工具的运行窗口：切换机型档位、显示安全区遮挡、调参、查看配置数值、收集页面报错。不上传包，不联网。
> 每项能力都能被脚本和 AI 调用（`drive.mjs` / `cli.mjs`），调用后回读页面里的实际值。

![预览台](screenshot.png)

## 它解决什么问题

小工具在手机上运行时，窗口尺寸由机型决定，顶部有状态栏和原生按钮，底部有 home 条。在桌面浏览器里直接打开页面，这些全都看不到：页面按浏览器窗口铺开，安全区取默认值。本地看着没问题，到了手机上布局错位。

preview-kit 把你的小工具页面放进一个固定尺寸的 iframe，按选定的机型档位（下文叫「档位」）设置这个 iframe 的宽高和像素比，再注入一份平台窗口信息的模拟数据，让页面按档位的取值布局。下文把 iframe 里的页面就叫「页面」。

## 能力一览

| 面向人的操作 | 面向脚本和 AI 的调用 | 做什么 |
|---|---|---|
| 顶栏 9 个档位按钮、自定义… | `profile(id)`、`profile({ w, h, … })` | 切换档位，页面重载后回读视口、像素比、安全区 |
| 重载、清存档 | `reload()`、`clearStorage()` | 重载页面；清掉页面的存档后重载 |
| 截图 | `shot(file)`、`matrix(ids, dir)` | 导出页面画面的原始分辨率 PNG；按档位批量出图 |
| 性能 | `fps(ms)` | 采样帧率、最长一帧、掉帧数 |
| 触摸 关 / 开 | `touch(on)` | 把鼠标操作转成 touch 事件派发给页面 |
| 调参 tab | `params()`、`set(key, value)` | 拖滑杆改参数，回读是否生效 |
| 数值 tab | `config()`、`search(q)` | 只读查看配置文件的关键参数和完整树 |
| 真机 tab | `risks()`、`checklist()`、`check(id)` | 自动检出真机上会出问题的写法；真机核对清单 |
| 日志 tab | `logs()` | 页面的 console 输出与未捕获错误 |
| — | `tap(x, y)`、`drag(…)`、`press(x, y, ms)` | 按页面坐标输入 |

「回读」指预览台从页面里读回的实际生效值。下文说某项调用「回读」，都是这个意思。

## 快速开始

需要 Node 18+。

```bash
git clone https://github.com/26048608982lp-ai/xhs-minitool-kit.git
cd xhs-minitool-kit
node preview-kit/serve.mjs example
```

浏览器会打开预览台，左边是一个示例页面（一个可以拖动的小球），右边是调参面板，通常不到一分钟。

试三件事：

1. 点顶栏的「Android 20:9」。左边的手机画面变成细长屏，红色遮挡条的位置跟着变。
2. 拖右边的「小球半径」滑杆。小球立刻变大。
3. 点页面底部的「制造一个报错」。右侧面板的「日志」tab 出现红色的 1，点开能看到那条 `ReferenceError`。

不想自动打开浏览器，加 `--no-open`。

## 接入自己的项目

预览台对项目有三个约定，第一个必需，其余按需。

### 1. 入口页 `game-dev.html`（必需）

项目根目录下放一个入口页，照 `example/game-dev.html`：

```html
<canvas id="gameCanvas"></canvas>
<script src="/_kit/preview-kit/profiles.js"></script>
<script src="/_kit/preview-kit/inject.js"></script>
<script src="你的脚本或打包产物.js"></script>
```

`inject.js` 必须排在自己的脚本前面。它做三件事：

- 把页面的 `devicePixelRatio` 改成档位的像素比；
- 挂上 `window.xhs`：`launchOptions.miniToolEnv.buildVersion` 和 `miniTool.getWindowInfo()`，后者返回档位的窗口与安全区取值；
- 用红条标出被状态栏、原生按钮、home 条遮住的区域。

`/_kit/` 指向本仓库的根目录。两种接法：

- 用 `serve.mjs` 起服务，映射已内置：`node preview-kit/serve.mjs <项目目录>`；
- 用项目自己的开发服务：加一条映射，把 `/_kit/` 开头的路径指向本仓库根目录（写法见 `serve.mjs` 的请求处理），再把浏览器打开到 `/_kit/preview-kit/dev.html?title=<显示名>&game=<项目id>`。

### 一键开发 `startDev()`（可选）

项目带构建链的（`build.mjs` + esbuild），在根目录写一个几行的 `dev.mjs` 调用 `startDev()`，`node dev.mjs` 一条命令做完「构建 → esbuild watch → 起服务 → 打开浏览器」，`Ctrl+C` 全部退出。启动逻辑只此一份，各项目的 `dev.mjs` 只留自己的配置：

```js
// dev.mjs
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const KIT_ROOT = '本仓库的检出位置'
const { startDev } = await import(pathToFileURL(path.join(KIT_ROOT, 'preview-kit/serve.mjs')).href)

const server = await startDev({
  root: path.dirname(fileURLToPath(import.meta.url)),
  port: Number(process.env.DEV_PORT) || 8140,   // 被占自动顺延，启动信息里会说明
  game: 'my-game',                              // 项目 id：/healthz 的 project、截图文件名前缀
  title: '我的游戏',
  watch: { entry: 'src/main.js', outfile: 'js/bundle-dev.js' },
})
```

入口页不想落盘的（比如 `index.html` 本身是构建产物），给 `entryTransform(html)`：`/game-dev.html` 改为每次请求现拼——函数拿到入口页内容，返回替换后的开发入口 HTML，返回空串视为改写失败（服务回 500）。

`node dev.mjs --no-open` 只起服务不开浏览器（无人值守跑回归时用）。`/healthz` 返回项目名、端口、进程号和版本，验证脚本据此确认「这个端口跑的是哪个项目」，不必写死端口。

### 2. 调参桥（可选）

页面监听来自预览台的消息，收到 `state.get` 时回一份参数声明，预览台按声明画出滑杆：

```js
var PARAMS = [{ key: 'speed', label: '弹跳速度', min: 1, max: 10, step: 0.5 }]
var values = { speed: 3 }
window.addEventListener('message', function (e) {
  var m = e.data
  if (!m || m.src !== 'dev-shell') return
  if (m.type === 'tuning.set' && m.payload) values[m.payload.k] = m.payload.v
  if (m.type === 'state.get') {
    e.source.postMessage({ src: 'dev-tuning', type: 'state.info',
      payload: { params: PARAMS.map(function (p) { return Object.assign({}, p, { value: values[p.key] }) }) } }, '*')
  }
})
```

完整写法（存到 sessionStorage、重载后仍生效）见 `example/game.js`。

### 3. 数值面板（可选）

在 `config/schema.json` 顶层写两个字段：

- `x-files`：数值面板展示 `config/` 下的哪些文件，如 `["game"]`；
- `x-summary`：顶部的关键参数摘要。每条给 `path`（相对该文件根，数字段是数组下标）、`label`、`format`（`percent`、`multiplier`、`currency`、`seconds`、`plain` 之一）。

样例见 `example/config/schema.json`。面板只读，不改文件。

## 给脚本和 AI 调用

预览台的每项能力都是 `window.PreviewKit` 上的一个函数，界面按钮调的就是它们。两种调用方式：

### 驱动库 `drive.mjs`

适合在验收脚本里用：开一个无头浏览器会话，连续做多个动作。

```js
import { open } from './preview-kit/drive.mjs'     // 绝对路径在 Windows 上写成 file:///D:/…
const pv = await open('http://127.0.0.1:8140')     // 连上已在跑的预览服务
await pv.profile('iphone-14')                      // → { ok, profile, actual, problems, … }
await pv.set('speed', 6)                           // → { key, value, applied }
await pv.shot('a.png')                             // 页面画面，原始分辨率
await pv.logs()                                    // → [{ t, level, text }]
await pv.close()
```

没有现成的服务时用 `launch({ root: '项目目录' })`：它用 `serve.mjs` 起一个，`close()` 时一并关掉。

### 命令行 `cli.mjs`

适合一次性调用。一条命令做一件事，结果输出 JSON。

```bash
node preview-kit/cli.mjs status --origin http://127.0.0.1:8140
node preview-kit/cli.mjs shot --origin http://127.0.0.1:8140 --profile iphone-14 --out a.png
node preview-kit/cli.mjs matrix --origin http://127.0.0.1:8140 --profiles iphone-x,iphone-14,android-20x9 --out shots
node preview-kit/cli.mjs risks --origin http://127.0.0.1:8140
node preview-kit/cli.mjs run --origin http://127.0.0.1:8140 --steps '[["profile","iphone-14"],["shot","a.png"],["logs"]]'
```

不给 `--origin` 而给 `--root <项目目录>`，命令会临时起一个服务，结束时关掉。全部能力见 `node preview-kit/cli.mjs --help`。

### 返回值的五条约定

1. **`ok: false` 就是失败。** 回读值与档位对不上（视口、像素比、安全区）、浏览器不支持合成触摸、等待超时，都会让 `ok` 变成 `false`，`problems` 里写明哪一项对不上。命令行此时退出码为 1，出错退出码为 2。
2. **`set()` 看 `applied`。** 页面没有声明这个参数，或回读到的值不是你设的值，`applied` 为 `false`。
3. **切档、重载、打开，返回时页面已经画出首帧。** 预览台等页面自己出过至少两帧才返回。不少页面在首帧绘制时才登记按钮，返回得太早，紧跟着的点击就会落空。要等素材加载完这类页面内部的条件，用 `wait(() => …)` 或命令行的 `--wait "<表达式>"`。
4. **操作之后立刻读日志，读得到。** 页面的报错同步送到预览台，不经过异步消息。
5. **`entry` 指到非游戏页时，`ok` 的含意变了。** 那类页面没有 `__DEV_INFO`，`status()` 只核对 iframe 视口与像素比（安全区无从比对），`actual` 为 `null`。

### 常用做法

```js
// 设备形状矩阵：三种屏形各截一张，顺带核对回读值
await pv.matrix(['iphone-x', 'iphone-14', 'android-20x9'], 'shots')

// 走触摸的输入路径：在页面坐标 (84, 520) 按住 600ms
await pv.touch(true)                 // 开着触摸模拟，到达页面的是 touch 事件
await pv.press(84, 520, 600)

// 等页面自己的就绪条件
await pv.wait(() => window.__game && window.__game.ready)
```

`tap`、`drag`、`press` 的坐标是页面的 CSS 像素，预览台负责换算到缩放后的屏幕位置。

### 非游戏页：`entry` 与 `stage`

预览台的 iframe 默认加载 `/game-dev.html`。项目里另有「不是游戏、但要按档位看」的页面时
（演出预览、片场、调试面板），用 `entry` 指过去，不必为它复制一份入口文件：

```bash
# 命令行：指到 pilot/stage.html
node preview-kit/serve.mjs <项目目录> --entry pilot/stage.html
node preview-kit/cli.mjs stage --root <项目目录> --entry pilot/stage.html
```

```js
// 驱动库
const pv = await launch({ root: '项目目录', entry: 'pilot/stage.html' })
const st = await pv.status()   // → entry: '/pilot/stage.html'
```

这类页面通常不引 `inject.js`（它只服务小工具的 `xhs` 模拟）。**没有 `__DEV_INFO` 不算失败**：
`status()` 退化为只比 iframe 的实际视口与像素比（`actual: null` 表示该页没接探针），
就绪判定改看文档 `readyState` + 页面自己声明就绪标志（`__stage` / `__rig` / `__game` / `__playableC` / `__vfxPreview`）。

页面挂上 `window.__stage` 后，还有四项读数能力（契约：`{ ready, errors, list(), select(id), tick(t), read() }`）：

| 驱动库 | 命令行 | 做什么 |
|---|---|---|
| `pv.stage()` | `stage` | 当前读数（含 `read()` 原样返回） |
| `pv.stageList()` | `stage-list` | 可演清单 `[{ id, kind, label, duration, loop }]` |
| `pv.stageSelect(id)` | `stage-select <id>` | 切到某个演出件并回读 |
| `pv.stageTick(t)` | `stage-tick <秒>` | 定位到绝对时刻并回读 |

`stageTick(t)` 的语义与 Godot 的 `AnimationPlayer.seek(seconds)` 对齐：吃绝对时刻、只求值不推进，
**同一个 `t` 调两次必须得到同一结果**——逐帧看、慢放、拖时间轴、跳帧录像都靠这一条成立。

```js
const pv = await launch({ root: '项目目录', entry: 'pilot/stage.html' })
await pv.stageTick(0.73)                 // → { ok, entry, read: { t, phase, probe, … } }
await pv.stageSelect('vfx:ring')
await pv.stageTick(0.73)                 // 两次结果一致 = 可重放
await pv.shot('hit.png')                 // 该时刻的画面
```


## 预览台验不了什么

预览台跑在桌面浏览器里，只模拟窗口尺寸、像素比和安全区。下面这些只有真机说了算：

- **声音。** 在我们的真机测试里，`<audio>`、`new Audio()`、`InnerAudioContext` 都不出声，能出声的只有 WebAudio 的 `decodeAudioData`。
- **包内图片。** 包内图片要用 `wx.createImage()` 加载；用 `new Image()` 在真机上加载包内图片，我们没有成功的记录。
- **触摸。** 真机只发触摸事件。预览台里默认走鼠标事件，打开「触摸」开关后才走触摸分支，而且只模拟单指。
- **绘制细节。** 九宫格、分片 `drawImage` 的接缝是 GPU 光栅化的结果，只在真机上看得见。
- **性能、字体、低端机的帧率。**

两处提醒：

**自动检出。** 页面加载 3 秒后，「真机」tab 检查两类写法并报出来：

| 写法 | 在预览台里 | 在真机上 | 改成 |
|---|---|---|---|
| `<audio>` 或 `new Audio()` | 能响 | 不出声 | WebAudio `decodeAudioData` |
| 只注册了 `mousedown`、`mouseup`、`click`，没有 `touchstart` 或 `pointerdown` | 能点 | 点不动 | 同时监听触摸事件 |

**真机核对清单。** 「真机」tab 里有 11 项要在真机上逐项操作的检查。勾选状态按项目保存；「复制汇报文本」把结果导出成一段带 ☑ ☐ 的文字，可以贴进提审记录。看完整清单：

```bash
node preview-kit/cli.mjs checklist --root example
```

## 已知限制

- **档位数值。** 各档的视口和像素比取自公开机型参数；状态栏、原生按钮、home 条的高度多数是估计值。拿到真机上 `getWindowInfo()` 的实际取值后，用「自定义…」校准，或改 `profiles.js`。
- **触摸模拟**只合成单指，力度和接触半径是常量，需要 Chrome 或 Edge。
- **自动检出**只查上表两类写法，而且只统计通过 `addEventListener` 注册的监听。Playwright 自己注入到页面里的监听已经排除；换别的自动化工具驱动时，它注入的监听会被算成页面的。
- **平台接口**只模拟 `buildVersion` 和 `getWindowInfo()`。`window.xhs` 的其余接口在预览台里不存在，页面里依赖它们的代码会走各自的兜底分支。
- **官方模拟器。** 平台另有本地调试用的官方模拟器（`redapp dev`，连接远程模拟器运行），更接近真实运行时。预览台不上传包、不联网，侧重档位切换、调参和数值面板。两者的能力范围我们没有逐项比对，以官方文档为准。
- **FPS 读数**来自桌面浏览器，只适合做改动前后的相对比较。页面不出帧时（标签页在后台），`fps()` 到点返回，结果里 `timedOut` 为 `true`。

## 自测

改过预览台的文件后先跑自测：

```bash
node preview-kit/selftest.mjs
```

它用驱动库把每项能力在示例项目上跑一遍，共 81 项断言，覆盖启动器（含 `startDev` 与拼接式入口）、预览台、自动检出的夹具和命令行。自测本身做过变异验证：把日志改回异步投递、去掉首帧就绪判定、让触摸模拟失效、让自动检出失效，四种改法都有对应的断言变红。

自测和驱动库需要 Playwright，仓库不自带。三种准备方式：

- 在本仓库执行 `npm i -D playwright`，再执行 `npx playwright install chromium`；
- 已有 Playwright 装在别处：复制 `preview-kit/local.config.example.mjs` 为 `local.config.mjs`，填上包目录；
- 设环境变量 `PLAYWRIGHT_MODULE`（包目录）和 `PLAYWRIGHT_CHROME`（浏览器可执行文件）。

不指定浏览器时，先试用系统里的 Chrome，没有再用 Playwright 自带的 Chromium。

## 文件

| 文件 | 作用 | 依赖 |
|---|---|---|
| `dev.html`、`shell.js`、`profiles.js`、`inject.js` | 预览台本体，在浏览器里运行 | 无 |
| `serve.mjs` | 本地启动器：静态服务、`/_kit/` 映射、`/healthz`、端口顺延；导出 `startServer()` / `startDev()`（一键开发） | Node 18+ |
| `drive.mjs`、`cli.mjs` | 驱动库与命令行 | Playwright |
| `selftest.mjs`、`selftest/fixtures/` | 自测与夹具 | Playwright |
| `package.json` | 版本号，`/healthz` 会报 | 无 |
| `../example/` | 示例项目，无构建步骤 | 无 |

更新记录见 [CHANGELOG.md](CHANGELOG.md)。
