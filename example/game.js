// game.js — preview-kit 示例项目（无构建步骤的纯静态页；真实项目这里是打包产物 preview/bundle-dev.js）
// 演示预览台的四条接入约定（见 ../preview-kit/README.md）：
//   ① 窗口/安全区：inject.js 的 mock 经 window.xhs.miniTool.getWindowInfo() 给出档位真值
//   ② 调参桥：壳 postMessage（src:'dev-shell'）↔ 本页回执（src:'dev-tuning'，state.info 带 params 声明）
//   ③ 数值面板：壳只读 config/schema.json 的 x-files / x-summary；取数仍是项目自己的 config/*.json
//   ④ 输入：touch 与 mouse 两条路径分别计数——用来验证壳的「触摸模拟」开关
(function () {
  'use strict';

  var canvas = document.getElementById('gameCanvas');
  var ctx = canvas.getContext('2d');
  var PAD = 12, BTN_W = 220, BTN_H = 44;
  // config/game.json 取到之前的兜底值
  var cfg = { ball: { radius: 24, speed: 3, color: '#FF7A59' }, round: { seconds: 60 } };
  var view = { w: 0, h: 0, dpr: 1, safeTop: 0, safeBottom: 0 };
  var ball = { x: 0, y: 0, vx: 120, vy: 90, held: false, tx: 0, ty: 0 };
  var input = { touch: 0, mouse: 0 }; // 两条输入路径各自收到的按下次数
  var errors = [];
  var buttons = [];
  var frames = 0; // 出过的帧数（按钮在首帧绘制时才登记：等它 ≥ 1 再操作）
  window.__example = { view: view, ball: ball, input: input, cfg: cfg, errors: errors, frames: function () { return frames; } }; // 自测与调试探针

  function fit() {
    view.w = window.innerWidth; view.h = window.innerHeight; view.dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  }
  fit();
  window.addEventListener('resize', fit);

  // ── ① 窗口与安全区：壳里由 inject.js 的 mock 给出；裸开没有 window.xhs → 视口即全屏、安全区为 0 ──
  if (window.xhs && window.xhs.miniTool && window.xhs.miniTool.getWindowInfo) {
    window.xhs.miniTool.getWindowInfo().then(function (info) {
      var btnBottom = Math.max(info.menuButtons.back.bottom, info.menuButtons.me.bottom, info.menuButtons.share.bottom);
      view.safeTop = Math.max(info.statusBarHeight, btnBottom + 8); // 与 xhs-bridge 的避让取法一致
      view.safeBottom = info.windowHeight - info.safeArea.bottom;
    });
  }
  ball.x = view.w / 2;
  ball.y = view.h / 2;

  // ── ③ 数值真源：config/game.json（壳的数值面板只读展示同一份文件）──
  fetch('config/game.json').then(function (r) { return r.json(); }).then(function (j) {
    ['radius', 'speed', 'color'].forEach(function (k) { if (j.ball && j.ball[k] != null) cfg.ball[k] = j.ball[k]; });
    if (j.round && j.round.seconds != null) cfg.round.seconds = j.round.seconds;
    applyTuning(); // 配置到位后，已存的调参覆盖要压在配置之上
  }).catch(function () { /* 取不到就沿用兜底值 */ });

  // ── ② 调参桥：声明式参数（协议 v2），壳按声明渲染滑杆 ──
  var SS_KEY = '__dev_tuning';
  var saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(SS_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  var PARAMS = [
    { key: 'speed', label: '弹跳速度', min: 1, max: 10, step: 0.5, note: '即时生效' },
    { key: 'radius', label: '小球半径', min: 8, max: 60, step: 1, note: '即时生效' }
  ];
  function applyTuning() {
    PARAMS.forEach(function (p) { if (saved[p.key] != null) cfg.ball[p.key] = saved[p.key]; });
  }
  applyTuning();
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.src !== 'dev-shell') return;
    if (m.type === 'tuning.set' && m.payload && m.payload.k != null) {
      saved[m.payload.k] = m.payload.v;
      try { sessionStorage.setItem(SS_KEY, JSON.stringify(saved)); } catch (err) { /* 隐私模式等：仅本次会话内存生效 */ }
      applyTuning();
    } else if (m.type === 'tuning.restart') {
      location.reload();
    } else if (m.type === 'state.get') {
      e.source.postMessage({
        src: 'dev-tuning', type: 'state.info',
        payload: {
          params: PARAMS.map(function (p) {
            var item = {};
            for (var k in p) item[k] = p[k];
            item.value = cfg.ball[p.key];
            return item;
          })
        }
      }, '*');
    }
  });

  // ── ④ 输入：触摸与鼠标两条路径（真实项目里这层在各游戏的 wx-shim）──
  function down(x, y, viaTouch) {
    input[viaTouch ? 'touch' : 'mouse']++;
    var b = hitButton(x, y);
    if (b) { press(b); return; }
    var r = cfg.ball.radius;
    if (Math.abs(x - ball.x) <= r + 16 && Math.abs(y - ball.y) <= r + 16) {
      ball.held = true; ball.tx = x; ball.ty = y; ball.vx = 0; ball.vy = 0;
    }
  }
  function move(x, y) { if (ball.held) { ball.tx = x; ball.ty = y; } }
  function up() { ball.held = false; }
  canvas.addEventListener('touchstart', function (ev) {
    if (!ev.touches[0]) return;
    down(ev.touches[0].clientX, ev.touches[0].clientY, true);
    ev.preventDefault();
  }, { passive: false });
  canvas.addEventListener('touchmove', function (ev) {
    if (ev.touches[0]) move(ev.touches[0].clientX, ev.touches[0].clientY);
    ev.preventDefault();
  }, { passive: false });
  canvas.addEventListener('touchend', up);
  canvas.addEventListener('touchcancel', up);
  var pressed = false;
  canvas.addEventListener('mousedown', function (ev) {
    if (ev.button !== 0) return;
    pressed = true;
    down(ev.clientX, ev.clientY, false);
  });
  window.addEventListener('mousemove', function (ev) { if (pressed) move(ev.clientX, ev.clientY); });
  window.addEventListener('mouseup', function () { if (pressed) { pressed = false; up(); } });

  function hitButton(x, y) {
    for (var i = buttons.length - 1; i >= 0; i--) {
      var b = buttons[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b;
    }
    return null;
  }
  // 模拟真实项目里最隐蔽的一类故障：处理器里的异常被上层 try/catch 接住，只进控制台、不成为页面错误
  //（wx-shim 就是这么包的）——壳的「日志」面板会把这类报错顶到明面上
  function press(btn) {
    try { btn.action(); } catch (err) {
      console.error('[example] 按钮处理出错（已捕获，只会进控制台）：', err);
      errors.push(String(err));
    }
  }
  function throwError() { return undefinedHandler(); }

  // ── 主循环 ──
  function step(dt) {
    var r = cfg.ball.radius, k = cfg.ball.speed;
    var left = PAD, right = view.w - PAD, top = view.safeTop + PAD, bottom = view.h - view.safeBottom - PAD - BTN_H - 8;
    if (ball.held) {
      ball.x += (ball.tx - ball.x) * Math.min(1, dt * 18);
      ball.y += (ball.ty - ball.y) * Math.min(1, dt * 18);
      ball.vx = (ball.tx - ball.x) * 6 * k; ball.vy = (ball.ty - ball.y) * 6 * k;
      return;
    }
    ball.x += ball.vx * k * dt * 0.4;
    ball.y += ball.vy * k * dt * 0.4;
    if (ball.x - r < left) { ball.x = left + r; ball.vx = Math.abs(ball.vx); }
    if (ball.x + r > right) { ball.x = right - r; ball.vx = -Math.abs(ball.vx); }
    if (ball.y - r < top) { ball.y = top + r; ball.vy = Math.abs(ball.vy); }
    if (ball.y + r > bottom) { ball.y = bottom - r; ball.vy = -Math.abs(ball.vy); }
  }
  function text(str, x, y, color, size, align) {
    ctx.fillStyle = color;
    ctx.font = (size || 12) + 'px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = align || 'left'; // 每次绘制都设对齐（行尾常被改回居中）
    ctx.fillText(str, x, y);
  }
  function draw() {
    var r = cfg.ball.radius;
    var g = ctx.createLinearGradient(0, 0, 0, view.h);
    g.addColorStop(0, '#1B2233'); g.addColorStop(1, '#0F1420');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, view.w, view.h);
    // 内容框：红色遮罩（状态栏/原生按钮、home 条）之外的区域，内容不该越出去
    var x = PAD, y = view.safeTop + PAD, w = view.w - PAD * 2, h = view.h - view.safeTop - view.safeBottom - PAD * 2;
    ctx.strokeStyle = 'rgba(159,195,255,.45)';
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
    ctx.fillStyle = cfg.ball.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.7)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    var lx = x + 10, ly = y + 22, lh = 19;
    text('视口 ' + view.w + '×' + view.h + ' @' + view.dpr, lx, ly, '#E8E8E8', 13); ly += lh;
    text('safeTop ' + view.safeTop + ' / safeBottom ' + view.safeBottom + '（来自档位 mock）', lx, ly, '#9FC3FF'); ly += lh;
    var viaTouch = input.touch > 0 && input.mouse === 0;
    text('触摸 ×' + input.touch + ' · 鼠标 ×' + input.mouse + (viaTouch ? ' ← 正在走触摸路径' : ''), lx, ly, viaTouch ? '#7BE0A3' : '#E8B74A'); ly += lh;
    text('半径 ' + r + ' · 速度 ' + cfg.ball.speed + '（config/game.json + 调参）', lx, ly, '#B9BCC6'); ly += lh;
    text('点底部按钮制造一个报错 → 看壳的「日志」面板', lx, ly, '#6A6D78'); ly += lh;
    var bx = (view.w - BTN_W) / 2, by = view.h - view.safeBottom - PAD - BTN_H;
    ctx.fillStyle = '#2C2E36';
    ctx.fillRect(bx, by, BTN_W, BTN_H);
    ctx.strokeStyle = '#3A3D47';
    ctx.strokeRect(bx + .5, by + .5, BTN_W - 1, BTN_H - 1);
    text('制造一个报错', view.w / 2, by + BTN_H / 2 + 5, '#E8E8E8', 13, 'center');
    buttons = [{ x: bx, y: by, w: BTN_W, h: BTN_H, action: throwError }];
    frames++;
  }
  var last = 0;
  function frame(ts) {
    var dt = Math.min((ts - last) / 1000 || 0, 0.05);
    last = ts;
    step(dt);
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  console.log('[example] 启动', view.w + '×' + view.h, '@' + view.dpr);
})();
