// profiles.js — 预览档位库（仅本地预览用，不进 zip——pack.py 白名单天然排除）
// 每档：w/h 视口 CSS 像素，dpr 设备像素比，statusBar 状态栏高，menuBottom 原生按钮区底边，
//       safeBottom 底部 home 条/手势条高，note 该档的取值来源（悬停提示用）。
// ⚠️ 除 note 另有说明的以外，menuBottom 与各档 statusBar/safeBottom 都是保守估计值，不是实测——
//    真机上拿到 getWindowInfo 真值后回填本表（壳也支持"自定义"档随时校准）。
// 顺序即按钮顺序。前 6 档的位置不要动：默认档取第 3 个（iPhone X），已存的档位与验收脚本按它取值。
window.__DEV_PROFILES = [
  { id: 'android-small',   name: 'Android 小屏',  w: 320, h: 569, dpr: 2,   statusBar: 24, menuBottom: 68, safeBottom: 0  },
  { id: 'iphone-classic',  name: 'iPhone 8',      w: 375, h: 667, dpr: 2,   statusBar: 20, menuBottom: 64, safeBottom: 0  },
  { id: 'iphone-x',        name: 'iPhone X',      w: 375, h: 812, dpr: 3,   statusBar: 44, menuBottom: 88, safeBottom: 34 },
  { id: 'iphone-xr',       name: 'iPhone XR',     w: 414, h: 896, dpr: 2,   statusBar: 48, menuBottom: 92, safeBottom: 34 },
  { id: 'android-main',    name: 'Android 主流',  w: 393, h: 851, dpr: 3,   statusBar: 36, menuBottom: 80, safeBottom: 16 },
  { id: 'android-tall',    name: 'Android 长屏',  w: 360, h: 780, dpr: 3,   statusBar: 33, menuBottom: 77, safeBottom: 16 },
  // v4 补齐形状矩阵里缺的档。上面「Android 长屏」360×780 实际是 19.5:9，不是 20:9
  { id: 'iphone-14',       name: 'iPhone 14',     w: 390, h: 844, dpr: 3,   statusBar: 47, menuBottom: 91, safeBottom: 34 },
  { id: 'android-20x9',    name: 'Android 20:9',  w: 412, h: 915, dpr: 3,   statusBar: 32, menuBottom: 76, safeBottom: 16,
    note: 'dpr 取整为 3（此类机型常见 2.625，取整免得画布出现半像素）' },
  { id: 'phone-413x903',   name: '长屏 413×903',  w: 413, h: 903, dpr: 3,   statusBar: 47, menuBottom: 91, safeBottom: 34,
    note: '视口取自一张真机截图，机型未确认；状态栏、原生按钮、home 条为估计值' }
];
