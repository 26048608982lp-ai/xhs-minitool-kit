# 更新日志

本文件记录 preview-kit（预览台）的版本变化，新版本在前。

## [4.2.0] — 2026-12-01

### 新增

- **iframe 入口可配 `entry`**：`startServer()` / `startDev()` / `cli.mjs` 都收 `entry`（相对项目根，默认 `game-dev.html`）。指向项目里的任意页面——如 `pilot/stage.html` 这类「片场 / 演出预览」页——就能让预览台去量它的档位与截图。`/healthz`、`shellUrl`、返回值都带上 `entry`，不必再为这类页面复制一份入口文件。
- **`stage` 四项读数能力**：页面上挂 `window.__stage = { ready, list(), select(id), tick(t), read() }` 时，壳与驱动可直接读写它 —— `PreviewKit.stageRead/stageSelect/stageTick/stageList`，对应 `drive.mjs` 的 `stage() / stageSelect() / stageTick() / stageList()` 与 `cli.mjs` 的 `stage / stage-list / stage-select / stage-tick`（片场页用 `--entry` 指路）。定位语义与 Godot 的 `seek(seconds)` 对齐：`stageTick(t)` 吃绝对时刻、纯求值，同一个 t 两次结果必须一致。
- 示例项目补 `example/stage.html` + `example/stage.js`（不引 inject.js 的最小片场页），自测用它覆盖整条链路。
- 自测 81 → **97 项**：新增「④ 片场入口与 stage 能力」一节（entry 三处落点、默认值不变、无探针页 status、驱动定位、四项读数、切档重排、截图、非片场页报错、两个 cli 命令）。

### 修复

- **驱动定位 iframe 写死 `/game-dev\.html/`**：`entry` 换成别的页面后，`drive.mjs` 的 `frame()` 找不到 iframe，所有 `evaluate` / `wait` 全部失效。改成按壳实际加载的 `entry` 生成正则，并排除壳页自身（壳 URL 的 query 里就含 entry 的值，只用文件名匹配会先命中外层壳页）。
- **`drive.wait()` 绑死旧 Frame**：切档 / 重载会销毁 iframe 的 Frame 对象，绑死时 `waitForFunction` 一直超时。改成在 page 上轮询、每轮重新查找 iframe，重载中途视为「还没就绪」。
- **无探针页面被判失败**：`status()` 见不到 `__DEV_INFO` 就直接 `ok:false`，导致片场这类不引 `inject.js` 的页面每切一次档都报错，脚本分不清「壳没落档」和「页面不接探针」。改成退化为只比 iframe 实际视口与 DPR，`actual: null` 表示该页面没有探针。
- **无探针页面切档后等满超时**：`waitReady()` 只认 `__DEV_INFO.frames()`。补一条兜底：文档 `readyState` 完成，且页面若声明了就绪标志（`__stage` / `__rig` / `__game` / `__playableC` / `__vfxPreview`）就等它为真。
- `drive.wait()` 的表达式字符串不再先在本进程求值（`window` 在 Node 里不存在），原样交给 Playwright 在页面里求值。

## [4.1.0] — 2026-11-26

### 新增

- **一键开发 `startDev()`**：`serve.mjs` 新增导出。「构建（根目录有 `build.mjs` 就先跑一次）→ esbuild watch → 起预览服务 → 打开浏览器」一条命令做完，`Ctrl+C` 全部退出，返回值带 `stop()`。各项目的 `dev.mjs` 从此只写几行配置，启动逻辑只此一份（已迁移 10 个项目：9 个游戏加 1 个工具页，最长的一份启动代码从 88 行收敛到 31 行）。
- **拼接式入口 `entryTransform`**：`startServer()` / `startDev()` 收 `entryTransform(html)` 后，`/game-dev.html` 不再要求是文件，而是每次请求现拼——入口页是构建产物的项目（如工具类）用它把 release 引用替换成预览台前置注入加 dev 产物，不留副本。返回空串或抛异常时回 500 并带原因。
- **`open` 选项**：起好后自动打开浏览器；环境变量 `CI` 存在或 `startDev` 的命令行带 `--no-open` 时不打开（无人值守跑回归用）。
- 自测补到 81 项：`startDev` / `entryTransform` / `open` 各路径（新夹具 `selftest/fixtures/injected-entry/`）。

## [4.0.0] — 2026-11-26

### 新增

- **通用启动器 `serve.mjs`**：一条命令起预览服务。静态服务、`/_kit/` 映射、`/healthz`（返回项目名、端口、进程号、版本）、端口被占自动顺延、`--no-open`。
- **给脚本和 AI 调用**：预览台的每项能力都是 `window.PreviewKit` 上的一个函数。驱动库 `drive.mjs` 供验收脚本用，命令行 `cli.mjs` 供一次性调用用，调用后回读页面里的实际值。
- **日志面板**：页面的 console 输出、未捕获错误、未处理的 Promise 拒绝，汇总到预览台的「日志」tab，错误数在 tab 上显示。
- **触摸模拟**：开关打开后，鼠标操作被转成 `touchstart`、`touchmove`、`touchend` 派发给页面，走页面的触摸分支。默认关。
- **真机面板**：11 项真机核对清单（勾选状态按项目保存，可导出成汇报文本）；自动检出两类真机上会出问题的写法（音频 API、只监听鼠标事件）。
- **档位库**从 6 档扩到 9 档：补上 iPhone 14（390×844）、Android 20:9（412×915）和一个 413×903 的长屏档。
- **示例项目 `example/`**：无构建步骤，演示入口页、调参桥、数值面板三个约定。
- **自测 `selftest.mjs`**：70 项断言，用驱动库在示例项目上跑；做过 4 组变异验证。

### 变更

- 「就绪」的判定改为：页面加载完、探针出现、平台桥就绪，并且页面自己出过至少两帧。之前的判定在页面画出首帧前就返回，紧跟着的点击会打不到按钮。
- 页面的日志和自动检出结果改为同步送到预览台。之前走异步消息，操作之后立刻读日志会读不到。
- 「清存档」保留预览台自己的设置（`__dev_` 前缀的键：档位、触摸开关、核对清单）。
- 入口页的加载时机改由 `shell.js` 控制：先写好档位和触摸开关，再加载页面。
- 移除右侧「素材」「关卡」「经济」三个置灰 tab。

### 修复

- 自动检出被驱动工具自己的监听污染：Playwright 驱动页面时会注入 `touchstart` 等一整套输入监听，「只监听鼠标」的页面时对时错地漏报。现在按 Playwright 的标记事件排除它那一批注册。
- `fps()` 在页面不出帧时到点返回并标 `timedOut`，不再无限等待。
- 驱动库 `open()` / `launch()` 失败时关掉已起的浏览器与本地服务。
- 数值面板某次加载失败后，「完整配置树」不再恢复显示的问题。

### 兼容性

已接入的项目不需要改代码：`/_kit/` 的映射路径和调参桥协议都没变。本版发布前在 9 个已接入的项目上跑过验收脚本（8 个游戏各 19 项、1 个工具页 18 项），全部通过；模板项目另做了打开检查。

## [3.2] — 2026-11-15

- 数值面板的文件清单改读 `schema.json` 的 `x-files`，不再写死。
- 调参协议 v2：页面在 `state.info` 里带 `params` 声明，预览台按声明画滑杆。
- 截图只取可见的 canvas。
- 「清存档」「性能」两个按钮实装。

## [3] — 2026-11-09

- 预览台收拢到本仓库，只此一份；各项目经 `/_kit/` 映射直读。
- 截图分两种形态：有 canvas 的直接取 canvas，没有的用 html2canvas。

## [2] — 2026-11-09

- 两栏布局：左边手机画面按比例缩放到一屏，右边是调参和数值面板。
- 调参改走消息桥，面板从游戏画面里挪到预览台。

## [1] — 2026-10-30

- 初版：6 个机型档位、窗口信息模拟、安全区红条。
