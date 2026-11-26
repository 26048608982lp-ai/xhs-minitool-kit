# xhs-minitool-kit

小红书小工具（minitool）**构建合规工具四件套**：扫得了禁令、打得出平台肯收的 zip、验得动最终表现。纯 Python 标准库，零依赖（仅 verify 需要 playwright）。

另含 **preview-kit 本地预览台**：在桌面浏览器里模拟小工具的运行窗口（机型档位、安全区遮挡、调参、数值面板），不上传包、不联网，每项能力都能被脚本和 AI 调用。Node 实现，本体零依赖（驱动与自测需要 Playwright）。

## 为什么存在

小红书小工具是跑在受限沙箱里的**纯离线 Web 静态包**，平台审核会直接拒收不合规的包。以下约束全部来自实测（详见 [docs/gotchas.md](docs/gotchas.md)）：

| 约束 | 踩坑后果 |
|---|---|
| zip 条目名必须正斜杠 | PowerShell `Compress-Archive` 打出的包（`css\main.css`）**直接拒收** |
| zip 白名单**不含任何音频格式** | mp3 打进包 → **拒收**；BGM 须 base64 内嵌进 JS |
| JS 基线 ES2017（Chrome 61） | 可选链 `?.` / 空值合并 `??` → **直接 SyntaxError 白屏** |
| CSP：禁内联 script / 行内事件 / eval | `onclick=`、内联 `<script>` → 运行时被拦 |
| 纯离线 | fetch/XHR/外部 URL/CDN 字体一律禁用 |

官方文档：https://miniapp-sandbox.xiaohongshu.com/minitool/doc

## preview-kit（本地预览台）

在桌面浏览器里模拟小工具的运行窗口，解决「本地看着没问题、到了手机上布局错位」：

- 9 个机型档位一键切换，红条标出状态栏、原生按钮、home 条遮住的区域；
- 调参滑杆、配置数值面板、页面日志汇总、真机核对清单；
- 每项能力都是预览台里的一个函数，界面按钮和脚本调的是同一份。验收脚本用驱动库 `drive.mjs`，一次性调用用命令行 `cli.mjs`，调用后回读页面里的实际值。

```bash
node preview-kit/serve.mjs example      # 打开预览台，跑自带的示例项目
node preview-kit/cli.mjs status --root example
node preview-kit/selftest.mjs           # 自测，需要 Playwright
```

接入自己的项目、给脚本和 AI 调用、预览台验不了什么，见 [preview-kit/README.md](preview-kit/README.md)；版本变化见 [preview-kit/CHANGELOG.md](preview-kit/CHANGELOG.md)。

## 快速开始

```bash
# 1. 扫描（五禁令 + ES2017 语法 + 文件白名单，扫的就是打包范围）
python scan.py <工具根目录>        # 根目录 = 含 index.html 的目录

# 2. 打包（正斜杠条目 + 音频拦截 + 回读验证）
python pack.py <工具根目录> 输出.zip

# 3. 一键链：build(可选) → scan → pack → 体积清单
python release.py <工具根目录>     # 目录下有 build.mjs 会先 node build.mjs

# 4. 无头终验：手机竖屏加载 + 截图 + console 收集（需 pip install playwright，优先用系统 Chrome）
python verify.py http://127.0.0.1:8080/index.html home 195,700
```

## 工具明细

| 工具 | 干什么 | 依赖 |
|---|---|---|
| `scan.py` | 五禁令（fetch/XHR/WebSocket/SSE/eval/new Function）+ CSP（内联 script/行内事件/iframe）+ ES2017 语法（`?.` `??` ESM）+ 外部 URL + 文件白名单 | 无 |
| `pack.py` | 只装 `index.html + js/ + assets/ + css/`，正斜杠条目，音频格式拦截，回读验证 | 无 |
| `release.py` | build（存在 build.mjs 才跑）→ scan → pack → 体积清单（assets >4MB 提醒压缩） | 无 |
| `verify.py` | 无头 Chromium 390×844 加载、按坐标点击、截图、console error 收集 | playwright（优先系统 Chrome，无则 `playwright install chromium`） |
| `sync-shared.py` | 跨仓共享模块同步器：本仓 `shared/`（真源）↔ 各业务仓 `_shared/` 副本，pull / --push 回灌，hash 摘要打印 | 无 |

## shared/ — 跨仓共享运行时模块（真源，2026-11-05 起）

`shared/` 存放多仓共用的运行时公共模块（跨形态平台层：xhs-bridge / cloud-kit / share-kit / asset-loader；小程序线引擎件：page-router / wx-api-shim / wxml-runtime / ui-kit，2026-11-09 上提），真源唯一母本；消费方（各业务仓）的 `_shared/` 是构建期副本，由各仓 `_tools/sync-shared.py`（本仓脚本的同名副本）维护同步。规则与清单见 [`shared/README.md`](shared/README.md)。

```bash
# 改共享模块的正确姿势（在任一业务仓改 _shared/ 后）：
python _tools/sync-shared.py <改动仓绝对路径> --push    # 回灌真源
python _tools/sync-shared.py <另一仓绝对路径>           # 消费仓拉取
```


## 立场声明

- 本工具集随作者自己的小红书小工具游戏迭代而更新，**as-is** 提供，不承诺响应 SLA
- 平台规则会变（版本分层 9.42→9.51+ 已发生多次），以官方文档为准；规则变了欢迎提 issue

## License

[MIT](LICENSE)
