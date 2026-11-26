// 本机配置样例。复制为 local.config.mjs（已列入 .gitignore，不会提交）后按本机情况填写。
// 两项都可以不填：不填 playwright 时按「本仓 node_modules → 全局 npm 目录」找；不填 chrome 时先用系统 Chrome。
export default {
  // Playwright 包目录（里面要有 package.json）。适合 playwright 装在别处、例如被别的全局工具内嵌的情况
  playwright: 'C:/Users/<你>/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright',
  // 浏览器可执行文件。想让结果可复现就钉一个版本：与所用 playwright 配套的 Chromium 在 ms-playwright 缓存目录里
  chrome: 'C:/Users/<你>/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe'
}
