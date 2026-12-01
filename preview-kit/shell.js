// shell.js — 预览壳 v4 交互逻辑真源（preview-kit 单份参数化；项目经 dev.mjs 或 serve.mjs 的 /_kit/ 映射直读，无副本）
// 结构：每项能力都是 PreviewKit 上的一个函数（文件末尾挂到 window），界面按钮只负责调用它。
//       AI 与验收脚本经 drive.mjs / cli.mjs 调同一批函数（见 README「AI 调用」），返回值一律可 JSON 化。
// 参数化：URL query ?title=<品牌名>&game=<id>&entry=<入口页>（缺省 title=预览台 game=app entry=game-dev.html）
//   entry 指向项目里的任意页面：片场/演出预览这类非游戏页也能量档位截图。
//   非游戏页可以不带 inject.js——那时页面没有 __DEV_INFO，status() 只比视口与 DPR，不比安全区。
// 桥协议（msg.src 区分端点；调参端在项目侧 preview/tuning.js，不接则面板无回执）：
//   壳 → iframe : { src:'dev-shell', type:'tuning.set',  payload:{k,v} }  改滑杆参数（即时生效，部分需重开）
//                 { src:'dev-shell', type:'tuning.diff', payload:'HARD' } 切难度（iframe 侧 persist 后自 reload）
//                 { src:'dev-shell', type:'tuning.restart' }            重开
//                 { src:'dev-shell', type:'state.get' }                 拉取当前调参态
//                 { src:'dev-shell', type:'touch.set', payload:true|false } 触摸模拟开关（inject.js 接收）
//   iframe → 壳 : { src:'dev-tuning', type:'state.info', payload:{difficulty,targetRate,spawnRate,params?} }
//                 { src:'dev-inject', type:'log',  payload:{level:'error'|'warn'|'log', text} }  页面控制台与未捕获错误的镜像
//                 { src:'dev-inject', type:'risk', payload:{id, text|null} }  真机差异探针命中 / 撤销
var SS_KEY = '__dev_profile';
var TOUCH_KEY = '__dev_touch';
var CL_PREFIX = '__dev_checklist:';
var QS = new URLSearchParams(location.search);
var GAME = QS.get('game') || 'app';
var TITLE = QS.get('title') || '预览台';
var ENTRY = '/' + String(QS.get('entry') || 'game-dev.html').replace(/^\/+/, '');

(function () {
  'use strict';
  document.title = TITLE + ' · 预览台';
  var brand = document.querySelector('header .brand');
  if (brand) brand.textContent = TITLE + ' · 预览台';

  var profiles = window.__DEV_PROFILES || [];
  var frame = document.getElementById('frame');
  var holder = document.getElementById('holder');
  var phone = frame.parentElement;
  var statusbar = document.getElementById('statusbar');
  var zoomLabel = document.getElementById('zoom-label');
  var current = null;
  var frameW = 375, frameH = 812, curScale = 1;
  var touchOn = false;
  var curTab = 'tuning';
  var lastTuning = null; // 最近一次 state.info 回执；页面重载后清空
  var logs = [];         // 本次加载以来的日志（页面重载时清空）
  var risks = {};        // 自动检出：id → 说明；false / 缺席 = 未命中
  var riskGraceOver = false; // 页面是否已通知「加载 3 秒的宽限期过了」——在此之前「没有命中」还不算结论

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, val);
    } catch (e) { /* 隐私模式等：读不到就按默认值走 */ }
    return null;
  }
  function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  try { current = JSON.parse(store(SS_KEY) || 'null'); } catch (e) {}

  // ── 状态条 ──
  var statusHold = 0;
  function flash(text) { statusbar.textContent = text; statusHold = Date.now() + 2500; } // 瞬时提示：这段时间内不被状态行覆盖
  function statusText(name) {
    return (name || current.name || '自定义') + ' — ' + frameW + '×' + frameH + '@' + current.dpr +
      ' → safeTop ' + safeTopOf(current) + ' / safeBottom ' + current.safeBottom +
      '（xhs-bridge 取 max(状态栏, 按钮底+8)） · 缩放 ' + Math.round(curScale * 100) + '%' +
      (touchOn ? ' · 输入：触摸模拟' : '');
  }
  function refreshStatus() {
    if (Date.now() < statusHold) return;
    statusbar.textContent = statusText();
  }
  function safeTopOf(p) { return Math.max(p.statusBar, p.menuBottom + 8); }

  // ── 缩放一屏适配：holder 提供缩放后占位并居中，phone transform 缩放（事件坐标浏览器自动映射） ──
  function fit() {
    var wrap = document.getElementById('frame-wrap');
    var availW = wrap.clientWidth - 32, availH = wrap.clientHeight - 32;
    var boxW = frameW + 20, boxH = frameH + 20; // phone padding 10×2
    curScale = Math.min(availW / boxW, availH / boxH, 1);
    phone.style.transform = 'scale(' + curScale + ')';
    holder.style.width = boxW * curScale + 'px';
    holder.style.height = boxH * curScale + 'px';
    zoomLabel.textContent = Math.round(curScale * 100) + '%';
    refreshStatus();
  }
  window.addEventListener('resize', fit);

  // ── iframe 就绪与状态回读 ──
  // ready = 页面加载完、inject.js 的探针 __DEV_INFO 出现、XhsBridge（若有）就绪，并且页面自己出过至少两帧——
  // 不少游戏在首帧绘制时才登记按钮、摆好布局，这之前点击或截图都太早。帧数由 inject.js 在页面里数
  //（不能在壳里数：实测壳页面的帧和 iframe 的帧并不同步，壳里两帧走完时页面可能还没画）
  function waitReady(timeout) {
    return new Promise(function (resolve) {
      var t0 = Date.now(), limit = timeout || 8000, done = false;
      function finish() { if (!done) { done = true; resolve(status()); } }
      function tick() {
        if (done) return;
        var w = null, info = null;
        try { w = frame.contentWindow; info = w && w.__DEV_INFO; } catch (e) { info = null; }
        if (info) {
          // 接了 inject.js 的页面：等它自己出过两帧（这个判据比数壳的帧可靠）
          var painted = typeof info.frames === 'function' && info.frames() >= 2;
          if (painted && (!w.XhsBridge || w.XhsBridge.ready)) return finish();
        } else if (w) {
          // 🔴 没接 inject.js 的页面（片场/演出预览这类）没有 __DEV_INFO：
          //    改用「文档 readyState 完成 + 页面自己声明的就绪标志」。
          //    直接判失败会让切档/重载一律等满 8 秒，而且 status() 也报不出真实视口。
          var why = readyFallback(w);
          if (why) return finish();
        }
        if (Date.now() - t0 >= limit) return finish();
        setTimeout(tick, 16);
      }
      tick();
    });
  }
  // 无探针页面的就绪兜底：DOM 完成即算就绪；页面若挂了 ready 标志（__stage/__rig/__game…）就等它为真
  function readyFallback(w) {
    try {
      if (w.document && w.document.readyState !== 'complete') return false;
      var flags = ['__stage', '__rig', '__game', '__playableC', '__vfxPreview'];
      var seen = false;
      for (var i = 0; i < flags.length; i++) {
        var v = w[flags[i]];
        if (!v) continue;
        seen = true;
        if (v.ready) return true;
      }
      // 挂了标志但还没 ready → 继续等；一个标志都没有 → DOM 完成就算（不知道该等什么）
      return seen ? false : true;
    } catch (e) { return true; }
  }
  // 让页面重载，等新页面就绪后回读状态。超时也返回（带 ok:false 与原因），不让调用方挂住
  function reloadPage(timeout) {
    return new Promise(function (resolve) {
      var settled = false;
      var guard = setTimeout(function () {
        if (!settled) { settled = true; var s = status(); s.ok = false; s.problems.push('等待页面重载超时'); resolve(s); }
      }, (timeout || 8000) + 2000);
      frame.addEventListener('load', function onLoad() {
        frame.removeEventListener('load', onLoad);
        if (settled) return;
        waitReady(timeout).then(function (s) { settled = true; clearTimeout(guard); resolve(s); });
      });
      frame.contentWindow.location.reload();
    });
  }
  function probeActual() {
    try { return frame.contentWindow.__DEV_INFO ? frame.contentWindow.__DEV_INFO.actual() : null; } catch (e) { return null; }
  }
  // iframe 自身的视口（不依赖页面的探针）：壳把 iframe 设成档位尺寸，正常应当一一对应
  function viewportNow() {
    try {
      var w = frame.contentWindow;
      if (!w) return null;
      return { w: w.innerWidth, h: w.innerHeight, dpr: w.devicePixelRatio };
    } catch (e) { return null; }
  }
  // 状态快照：档位期望值 ↔ 页面实测值逐项比对。ok=false 说明预览壳没把档位真正落到页面上，这时的画面不可信
  function status() {
    var expected = { safeTop: safeTopOf(current), safeBottom: current.safeBottom };
    var actual = probeActual();
    var problems = [];
    // 🔴 页面没引 inject.js（如片场/演出预览这类非游戏页）时没有 __DEV_INFO：
    //    这时只比「iframe 实际视口」与档位——安全区无从比对，不算问题。
    //    不能直接判失败，否则每切一次档都 ok:false，脚本分不清「壳没落档」和「页面不接探针」。
    if (!actual) {
      var vp = viewportNow();
      if (!vp) problems.push('页面尚未就绪（读不到 iframe 视口）');
      else if (vp.w !== current.w || vp.h !== current.h) {
        problems.push('视口 ' + vp.w + '×' + vp.h + ' ≠ 档位 ' + current.w + '×' + current.h);
      }
    } else {
      if (actual.viewport.w !== current.w || actual.viewport.h !== current.h) {
        problems.push('视口 ' + actual.viewport.w + '×' + actual.viewport.h + ' ≠ 档位 ' + current.w + '×' + current.h);
      }
      if (actual.viewport.dpr !== current.dpr) problems.push('DPR ' + actual.viewport.dpr + ' ≠ 档位 ' + current.dpr);
      // layout 的字段缺了就不比（有的项目 XhsBridge.layout 不带某一项）
      if (actual.layout) {
        if (typeof actual.layout.safeTop === 'number' && actual.layout.safeTop !== expected.safeTop) {
          problems.push('safeTop ' + actual.layout.safeTop + ' ≠ 期望 ' + expected.safeTop + '（走了降级路径？）');
        }
        if (typeof actual.layout.safeBottom === 'number' && actual.layout.safeBottom !== expected.safeBottom) {
          problems.push('safeBottom ' + actual.layout.safeBottom + ' ≠ 期望 ' + expected.safeBottom);
        }
      }
    }
    var errCount = 0, warnCount = 0;
    logs.forEach(function (l) { if (l.level === 'error') errCount++; else if (l.level === 'warn') warnCount++; });
    return {
      ok: problems.length === 0, problems: problems,
      title: TITLE, game: GAME, entry: ENTRY, profile: current, frame: { w: frameW, h: frameH }, scale: curScale,
      touchSim: touchOn, tab: curTab, expected: expected, actual: actual, tuning: lastTuning,
      logCounts: { error: errCount, warn: warnCount, total: logs.length },
      riskGraceOver: riskGraceOver,
      risks: Object.keys(risks).filter(function (id) { return risks[id]; }).map(function (id) { return { id: id, text: risks[id] }; })
    };
  }

  // ── 档位 ──
  function renderButtons() {
    var box = document.getElementById('profiles');
    box.innerHTML = '';
    profiles.forEach(function (p) {
      var b = document.createElement('button');
      b.textContent = p.name;
      b.title = p.w + '×' + p.h + ' @' + p.dpr + ' · ' + (p.note || '状态栏 / 原生按钮高度为估计值');
      if (current && current.id === p.id) b.className = 'active';
      b.addEventListener('click', function () { setProfile(p.id); });
      box.appendChild(b);
    });
  }
  function applyProfile(p) {
    current = p;
    store(SS_KEY, JSON.stringify(p));
    frameW = p.w; frameH = p.h;
    frame.style.width = p.w + 'px';
    frame.style.height = p.h + 'px';
    renderButtons();
    fit();
    resetSessionPanels();
    return reloadPage();
  }
  function setProfile(idOrSpec) {
    var p;
    if (typeof idOrSpec === 'string') {
      p = profiles.filter(function (x) { return x.id === idOrSpec; })[0] || null;
    } else if (idOrSpec && idOrSpec.w && idOrSpec.h) {
      var base = current || profiles[0];
      var num = function (v, dflt) { var x = Number(v); return isFinite(x) && x > 0 ? x : dflt; };
      p = {
        id: 'custom', name: '自定义',
        w: num(idOrSpec.w, 375), h: num(idOrSpec.h, 812), dpr: num(idOrSpec.dpr, base.dpr),
        statusBar: num(idOrSpec.statusBar, base.statusBar),
        menuBottom: num(idOrSpec.menuBottom, base.menuBottom),
        safeBottom: num(idOrSpec.safeBottom, base.safeBottom)
      };
    }
    if (!p) {
      return Promise.reject(new Error('没有这个档位：' + JSON.stringify(idOrSpec) + '（可用：' +
        profiles.map(function (x) { return x.id; }).join(' / ') + '，或传 { w, h, … } 自定义）'));
    }
    return applyProfile(p);
  }

  // ── 自定义档（界面） ──
  document.getElementById('btn-custom').addEventListener('click', function () {
    var c = document.getElementById('custom');
    c.classList.toggle('open');
    var base = current || profiles[0];
    ['w', 'h', 'dpr', 'statusBar', 'menuBottom', 'safeBottom'].forEach(function (k) {
      document.getElementById('c-' + k).value = base[k];
    });
  });
  document.getElementById('c-apply').addEventListener('click', function () {
    var num = function (id, dflt) { var v = Number(document.getElementById(id).value); return v > 0 ? v : dflt; };
    setProfile({
      w: num('c-w', 375), h: num('c-h', 812), dpr: num('c-dpr', 2),
      statusBar: num('c-statusBar', 44), menuBottom: num('c-menuBottom', 88), safeBottom: num('c-safeBottom', 0)
    });
  });

  // ── 触摸模拟开关：状态存 localStorage，inject.js 在页面加载时读；开着时随时可切，不用重载 ──
  var touchBtn = document.getElementById('btn-touch');
  function setTouch(on) {
    touchOn = !!on;
    store(TOUCH_KEY, touchOn ? '1' : '0');
    touchBtn.textContent = '触摸 ' + (touchOn ? '开' : '关');
    touchBtn.classList.toggle('active', touchOn);
    send('touch.set', touchOn);
    refreshStatus();
    // 回读 inject.js 里的实际状态：浏览器不支持合成 Touch 事件时它会保持 false
    return delay(80).then(function () {
      var actual = null;
      try { actual = frame.contentWindow.__DEV_INFO ? frame.contentWindow.__DEV_INFO.touchSim() : null; } catch (e) { actual = null; }
      return { ok: actual === touchOn, touchSim: touchOn, actual: actual };
    });
  }
  touchBtn.addEventListener('click', function () { setTouch(!touchOn); });

  // ── 清存档：清页面的 localStorage + sessionStorage 并重载。壳自己的设置（__dev_ 前缀）保留 ──
  function clearStorage() {
    var docWin;
    try { docWin = frame.contentWindow; } catch (e) { docWin = null; }
    if (!docWin || !docWin.localStorage) return Promise.reject(new Error('页面文档未就绪'));
    var removed = 0;
    try {
      Object.keys(docWin.localStorage).forEach(function (k) {
        if (k.indexOf('__dev_') === 0) return; // 档位 / 触摸开关 / 核对清单是壳的状态，不是页面存档
        docWin.localStorage.removeItem(k);
        removed++;
      });
      docWin.sessionStorage.clear();
    } catch (e) { return Promise.reject(e); }
    resetSessionPanels();
    return reloadPage().then(function (s) { s.removed = removed; return s; });
  }

  // ── 性能/FPS：壳侧 rAF 采样——同源 iframe 与父页面同主线程同渲染管线，掉帧一致 ──
  // 标签页不出帧（被切到后台）时 rAF 不触发：到点也返回，fps 记 0 并标 timedOut，不让调用方无限等
  function sampleFps(ms) {
    return new Promise(function (resolve) {
      var t0 = 0, last = 0, frames = 0, worst = 0, dropped = 0, limit = ms || 2000, done = false;
      var guard = setTimeout(function () { finish(true); }, limit + 1500);
      function finish(timedOut) {
        if (done) return;
        done = true;
        clearTimeout(guard);
        resolve({ fps: t0 ? Math.round(frames * 1000 / (last - t0)) : 0, frames: frames, ms: t0 ? Math.round(last - t0) : 0,
          worstMs: Math.round(worst), dropped: dropped, timedOut: !!timedOut });
      }
      function tick(ts) {
        if (done) return;
        if (!t0) { t0 = ts; last = ts; return requestAnimationFrame(tick); }
        var dt = ts - last;
        last = ts; frames++;
        if (dt > worst) worst = dt;
        if (dt > 25) dropped++; // 一帧超过 25ms（不到 40fps）算掉帧
        if (ts - t0 >= limit) return finish(false);
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });
  }
  var fpsOn = false;
  var perfBtn = document.getElementById('btn-perf');
  function fpsLoop() {
    if (!fpsOn) return;
    sampleFps(1000).then(function (s) {
      if (!fpsOn) return;
      perfBtn.textContent = '性能 ' + s.fps;
      fpsLoop();
    });
  }
  perfBtn.addEventListener('click', function () {
    fpsOn = !fpsOn;
    if (fpsOn) { perfBtn.textContent = '性能…'; fpsLoop(); } else perfBtn.textContent = '性能';
  });

  // ── 截图 ──
  // capture() 只取数据（canvas 形态：同源取页面内最大「可见」canvas 的原始分辨率；无可见 canvas 的 DOM 页走 html2canvas），
  // 界面按钮拿到后触发下载，脚本拿到后落盘。可见过滤：offsetWidth/Height > 0 且未移出视口（工具类常有隐藏的海报 canvas）
  function capture() {
    var doc;
    try { doc = frame.contentDocument; } catch (e) { doc = null; }
    if (!doc || !doc.body) return Promise.reject(new Error('页面文档未就绪'));
    var canvases = Array.prototype.slice.call(doc.querySelectorAll('canvas')).filter(function (c) {
      return c.offsetWidth > 0 && c.offsetHeight > 0 && c.getBoundingClientRect().left > -c.offsetWidth;
    });
    if (canvases.length) {
      var src = canvases.reduce(function (a, b) { return (a.width * a.height >= b.width * b.height) ? a : b; });
      var out = document.createElement('canvas');
      out.width = src.width; out.height = src.height;
      out.getContext('2d').drawImage(src, 0, 0);
      return Promise.resolve({ kind: 'canvas', width: src.width, height: src.height, dataUrl: out.toDataURL('image/png') });
    }
    return new Promise(function (resolve, reject) {
      var s = doc.createElement('script');
      s.src = '/_kit/preview-kit/vendor/html2canvas.min.js'; // 懒加载进页面文档，在页面上下文里对 body 截图
      s.onload = function () {
        var w = doc.defaultView;
        if (!w.html2canvas) return reject(new Error('html2canvas 加载失败'));
        w.html2canvas(doc.body, { scale: (current && current.dpr) || 2, backgroundColor: null }).then(function (cv) {
          resolve({ kind: 'dom', width: cv.width, height: cv.height, dataUrl: cv.toDataURL('image/png') });
        }, function (e) { reject(e instanceof Error ? e : new Error(String(e))); });
      };
      s.onerror = function () { reject(new Error('html2canvas 加载失败')); };
      doc.head.appendChild(s);
    });
  }
  document.getElementById('btn-reload').addEventListener('click', function () {
    resetSessionPanels();
    reloadPage();
  });
  document.getElementById('btn-shot').addEventListener('click', function () {
    flash('截图…');
    capture().then(function (cap) {
      var name = GAME + '-shot-' + (current && current.id || 'custom') + '-' + Date.now() + '.png';
      var a = document.createElement('a');
      a.download = name;
      a.href = cap.dataUrl;
      a.click();
      flash('已截图 → ' + name + '（' + cap.width + '×' + cap.height + '）');
    }, function (e) { flash('截图失败：' + (e && e.message || e)); });
  });
  document.getElementById('btn-clear').addEventListener('click', function () {
    clearStorage().then(function (s) { flash('已清存档 ' + s.removed + ' 键（保留壳的设置）' + (s.ok ? '' : ' · ' + s.problems.join('；'))); },
      function (e) { flash('清存档失败：' + (e && e.message || e)); });
  });

  // ── postMessage 桥：发命令 + 收回执 ──
  function send(type, payload) {
    frame.contentWindow.postMessage({ src: 'dev-shell', type: type, payload: payload }, '*');
  }
  var tuningWaiters = [];
  // inject.js 的日志与自动检出：同源时它直接调本函数（同步送达，脚本操作后立刻读得到），postMessage 作为兜底走同一段
  function onInjectMessage(m) {
    if (m.type === 'log' && m.payload) pushLog(m.payload.level, m.payload.text);
    else if (m.type === 'risk' && m.payload) setRisk(m.payload.id, m.payload.text);
    else if (m.type === 'riskGraceOver') { riskGraceOver = true; renderRiskHint(); }
  }
  window.__devInject = function (m) {
    try { if (m && m.src === 'dev-inject') onInjectMessage(m); } catch (e) { /* 壳自己的错不能抛回页面的调用栈 */ }
  };
  window.addEventListener('message', function (e) {
    var m = e.data;
    if (!m) return;
    if (m.src === 'dev-tuning' && m.type === 'state.info') {
      lastTuning = m.payload || {};
      syncTuningPanel(m.payload);
      tuningWaiters.splice(0).forEach(function (w) { clearTimeout(w.timer); w.resolve(lastTuning); });
    } else if (m.src === 'dev-inject') {
      onInjectMessage(m);
    }
  });
  frame.addEventListener('load', function () {
    // 页面每次重载（切档/切难度/重开）后重新拉取调参态回填面板
    setTimeout(function () { send('state.get'); refreshStatus(); }, 400);
    send('state.get');
  });

  // ── 编辑区 Tab ──
  var tabs = document.querySelectorAll('#tabs button[data-tab]');
  var panelLog = document.getElementById('panel-log');
  function setTab(name) {
    var known = false;
    tabs.forEach(function (x) {
      var on = x.getAttribute('data-tab') === name;
      x.classList.toggle('active', on);
      if (on) known = true;
    });
    if (known) curTab = name;
    document.querySelectorAll('.panel').forEach(function (p) { p.hidden = p.id !== 'panel-' + curTab; });
    if (curTab === 'config') loadConfig();
    if (curTab === 'log') panelLog.scrollTop = panelLog.scrollHeight;
    return curTab;
  }
  tabs.forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
  });

  // ── 调参面板（不接调参桥的项目：state.get 无回执 → 滑杆保持默认值，操作无副作用） ──
  var diffBox = document.getElementById('tun-diff');
  ['EASY', 'NORMAL', 'HARD'].forEach(function (d) {
    var b = document.createElement('button');
    b.textContent = d;
    b.setAttribute('data-diff', d);
    b.addEventListener('click', function () { restartWith('tuning.diff', d, 'difficulty', d); });
    diffBox.appendChild(b);
  });
  function bindRange(rid, oid, key) {
    var r = document.getElementById(rid), o = document.getElementById(oid);
    r.addEventListener('input', function () {
      var v = parseFloat(r.value);
      o.textContent = v.toFixed(2);
      send('tuning.set', { k: key, v: v });
    });
  }
  bindRange('r-target', 'o-target', 'targetRate');
  bindRange('r-spawn', 'o-spawn', 'spawnRate');
  document.getElementById('tun-restart').addEventListener('click', function () { restartWith('tuning.restart', undefined); });

  // 拉取调参态：发 state.get，等下一次 state.info 回执。页面不接调参桥时超时返回 null
  function getState(timeout) {
    return new Promise(function (resolve) {
      var w = { resolve: resolve, timer: null };
      w.timer = setTimeout(function () {
        var i = tuningWaiters.indexOf(w);
        if (i >= 0) tuningWaiters.splice(i, 1);
        resolve(lastTuning);
      }, timeout || 1500);
      tuningWaiters.push(w);
      send('state.get');
    });
  }
  function setParam(key, value) {
    send('tuning.set', { k: key, v: value });
    return getState().then(function (st) {
      var applied = false;
      if (st) {
        (st.params || []).forEach(function (p) { if (p.key === key && Number(p.value) === Number(value)) applied = true; });
        if (st[key] !== undefined && Number(st[key]) === Number(value)) applied = true; // 旧协议：difficulty / targetRate / spawnRate 平铺
      }
      return { key: key, value: value, applied: applied, state: st };
    });
  }
  // 发一条会让页面自己重载的命令（切难度 / 重开）。等不到重载（页面没接调参桥）也不挂住
  function restartWith(type, payload, extraKey, extraVal) {
    return new Promise(function (resolve) {
      var settled = false;
      var guard = setTimeout(function () {
        if (!settled) { settled = true; var r = { reloaded: false }; if (extraKey) r[extraKey] = extraVal; resolve(r); }
      }, 1500);
      resetSessionPanels();
      frame.addEventListener('load', function onLoad() {
        frame.removeEventListener('load', onLoad);
        if (settled) return;
        settled = true;
        clearTimeout(guard);
        waitReady().then(function (s) { s.reloaded = true; resolve(s); });
      });
      send(type, payload);
    });
  }

  function syncTuningPanel(p) {
    if (!p) return;
    // v2 分支：回执带 params 声明数组 → 壳按声明动态渲染（消费方自定义参数集）
    if (p.params && p.params.length) { renderDynamicTuning(p); return; }
    document.getElementById('tun-fixed').hidden = false;
    document.getElementById('tun-dynamic').hidden = true;
    diffBox.querySelectorAll('[data-diff]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-diff') === p.difficulty);
    });
    if (p.targetRate != null) {
      document.getElementById('r-target').value = p.targetRate;
      document.getElementById('o-target').textContent = Number(p.targetRate).toFixed(2);
    }
    if (p.spawnRate != null) {
      document.getElementById('r-spawn').value = p.spawnRate;
      document.getElementById('o-spawn').textContent = Number(p.spawnRate).toFixed(2);
    }
  }

  // 调参协议 v2：state.info.params = [{key,label,min,max,step,format,note,value}]，
  // 无 difficulty 字段则不出难度卡。命令通道复用 tuning.set/restart 不变。
  function renderDynamicTuning(p) {
    document.getElementById('tun-fixed').hidden = true;
    var box = document.getElementById('tun-dynamic');
    box.hidden = false;
    var fmt = function (item, v) { return item.format === 'percent' ? Math.round(v * 100) + '%' : String(v); };
    var html = '';
    if (p.difficulty != null) {
      html += '<div class="card"><h3>难度</h3><div class="diff-row">';
      html += ['EASY', 'NORMAL', 'HARD'].map(function (d) {
        return '<button data-diff="' + d + '"' + (d === p.difficulty ? ' class="active"' : '') + '>' + d + '</button>';
      }).join('');
      html += '</div><div class="note">切换后自动重载生效</div></div>';
    }
    p.params.forEach(function (item) {
      var val = item.value != null ? item.value : 0;
      html += '<div class="card"><h3>' + esc(item.label) + '</h3>'
        + '<label><output id="dyn-out-' + item.key + '">' + esc(fmt(item, val)) + '</output></label>'
        + '<input id="dyn-in-' + item.key + '" type="range" min="' + item.min + '" max="' + item.max + '" step="' + item.step + '" value="' + val + '">'
        + (item.note ? '<div class="note">' + esc(item.note) + '</div>' : '')
        + '</div>';
    });
    html += '<div class="card"><h3>会话</h3><button class="wide" id="dyn-restart">重开生效</button>'
      + '<div class="note">调参存 sessionStorage（__dev_tuning），reload 后仍生效；不进 zip</div></div>';
    box.innerHTML = html;
    box.querySelectorAll('[data-diff]').forEach(function (b) {
      b.addEventListener('click', function () { restartWith('tuning.diff', b.getAttribute('data-diff')); });
    });
    p.params.forEach(function (item) {
      var r = document.getElementById('dyn-in-' + item.key);
      var o = document.getElementById('dyn-out-' + item.key);
      if (!r || !o) return;
      r.addEventListener('input', function () {
        var v = parseFloat(r.value);
        o.textContent = fmt(item, v);
        send('tuning.set', { k: item.key, v: v });
      });
    });
    var rs = document.getElementById('dyn-restart');
    if (rs) rs.addEventListener('click', function () { restartWith('tuning.restart', undefined); });
  }

  // ── 数值面板 ──
  // ① 关键参数摘要（真源=config/schema.json 顶层 x-summary 白名单：dot path 深取值（数字段=数组索引）+ format 渲染 + 值缺失自动隐藏条目）
  // ② 完整配置树（全量 flatten）
  // 文件清单真源 = schema 顶层 x-files；缺省 fallback 经营同构组（旧 schema 无 x-files 时行为不变）
  var CFG_DEFAULT_FILES = ['cosmetics', 'customers', 'economy', 'game', 'products', 'progression'];
  var DOMAIN_META = { // 域显示名与图标（仅展示层；白名单在项目侧 schema）
    economy: ['💰', '经济'], progression: ['📈', '节奏'], customers: ['👥', '客群'],
    products: ['🧾', '商品'], game: ['🏷️', '品牌'], cosmetics: ['🎨', '装扮']
  };
  var cfgFiles = [], cfgRows = null, cfgJson = null, cfgSummary = null, cfgError = null, cfgPromise = null;
  function flatten(obj, prefix, file, out) {
    Object.keys(obj).forEach(function (k) {
      var p = prefix ? prefix + '.' + k : k;
      var v = obj[k];
      if (v && typeof v === 'object') flatten(v, p, file, out);
      else out.push({ file: file, path: p, value: v });
    });
  }
  function getVal(obj, path) { // "EASY_GOALS.0.targetRevenue" —— 数字段按数组索引
    return path.split('.').reduce(function (acc, key) {
      return acc == null ? undefined : acc[key];
    }, obj);
  }
  function fmtVal(v, format) {
    if (v == null) return '';
    switch (format) {
      case 'percent': return Math.round(v * 100) + '%';
      case 'multiplier': return v + 'x';
      case 'currency': return '￥' + v;
      case 'seconds': return v + 's';
      default: return String(v);
    }
  }
  function buildSummary(xSummary, schema) {
    var out = [];
    if (!xSummary || !cfgJson) return out;
    Object.keys(xSummary).forEach(function (domain) {
      var root = cfgJson[domain]; // domain 键=域文件名，path 相对该文件根
      (xSummary[domain] || []).forEach(function (f) {
        var raw = root ? getVal(root, f.path) : undefined;
        if (raw == null) return; // 值缺失自动隐藏条目（不显示空行）
        out.push({ domain: domain, label: f.label, path: f.path, format: f.format || 'plain', value: raw, text: fmtVal(raw, f.format) });
      });
    });
    return out;
  }
  function renderSummary(summary) {
    var box = document.getElementById('cfg-summary');
    if (!summary || !summary.length) {
      box.innerHTML = '<div class="cfg-empty">本工具未声明关键参数（config/schema.json 无 x-summary，或条目均缺失）</div>';
      return;
    }
    var html = '', lastDomain = null, entries = [];
    summary.forEach(function (e) {
      if (e.domain !== lastDomain) {
        if (entries.length) html += '<div class="sum-row"><span class="sum-domain">' + entries[0] + '</span><span class="sum-entries">' + entries[1].join('') + '</span></div>';
        var meta = DOMAIN_META[e.domain] || ['📄', e.domain];
        lastDomain = e.domain;
        entries = [meta[0] + ' ' + meta[1], []];
      }
      entries[1].push('<span class="sum-entry">' + esc(e.label) + ' <b>' + esc(e.text) + '</b></span>');
    });
    if (entries.length) html += '<div class="sum-row"><span class="sum-domain">' + entries[0] + '</span><span class="sum-entries">' + entries[1].join('') + '</span></div>';
    box.innerHTML = html;
  }
  function loadConfigData() {
    if (cfgPromise) return cfgPromise;
    cfgError = null;
    cfgPromise = fetch('/config/schema.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (schema) {
      var declared = !!(schema && schema['x-files']); // 区分「无 config」与「声明文件缺失」两种失败提示
      cfgFiles = (schema && schema['x-files']) || CFG_DEFAULT_FILES;
      return Promise.all(cfgFiles.map(function (f) {
        return fetch('/config/' + f + '.json').then(function (r) {
          if (!r.ok) throw new Error(f + '.json ' + r.status);
          return r.json();
        }).then(function (j) {
          var out = [];
          flatten(j, '', f, out);
          return { j: j, rows: out };
        });
      })).then(function (lists) {
        cfgJson = {};
        cfgRows = [];
        lists.forEach(function (r, i) { cfgJson[cfgFiles[i]] = r.j; cfgRows = cfgRows.concat(r.rows); });
        cfgSummary = buildSummary(schema && schema['x-summary']);
        renderSummary(cfgSummary);
        renderConfig(document.getElementById('cfg-search').value);
        document.getElementById('cfg-full').style.display = ''; // 上次失败时被隐藏过，取成功后恢复
      }).catch(function (e) {
        cfgError = declared
          ? 'config/schema.json x-files 声明的文件加载失败（' + e.message + '）——检查 x-files 与 config/ 目录是否一致'
          : '本工具无 config/ 数值真源（' + e.message + '）——可在 schema 声明 x-files + x-summary 接入数值面板';
        cfgPromise = null; // 失败不缓存：下次打开数值 tab 重新取（文件修好即恢复）
        cfgRows = [];
        cfgFiles = [];
        document.getElementById('cfg-summary').innerHTML = '';
        document.getElementById('cfg-list').innerHTML = '<div class="cfg-empty">' + cfgError + '</div>';
        document.getElementById('cfg-full').style.display = 'none';
      });
    });
    return cfgPromise;
  }
  // 界面入口：已有数据只重画；没取过或上次失败才取
  function loadConfig() {
    var search = document.getElementById('cfg-search');
    if (cfgRows) { renderConfig(search.value); return; }
    loadConfigData().then(function () { if (cfgRows) renderConfig(search.value); });
  }
  function getConfig() {
    return loadConfigData().then(function () {
      return { files: cfgFiles.slice(), summary: cfgSummary || [], rows: cfgRows || [], error: cfgError };
    });
  }
  function searchConfig(query) {
    return getConfig().then(function (c) {
      var kw = String(query == null ? '' : query).toLowerCase();
      if (!kw) return c.rows;
      return c.rows.filter(function (r) {
        return r.path.toLowerCase().indexOf(kw) >= 0 || String(r.value).toLowerCase().indexOf(kw) >= 0;
      });
    });
  }
  function renderConfig(q) {
    var box = document.getElementById('cfg-list');
    var kw = (q || '').toLowerCase();
    var full = document.getElementById('cfg-full');
    if (kw) full.open = true; // 搜索时自动展开全量树
    var rows = kw ? cfgRows.filter(function (r) {
      return r.path.toLowerCase().indexOf(kw) >= 0 || String(r.value).toLowerCase().indexOf(kw) >= 0;
    }) : cfgRows;
    if (!rows.length) { box.innerHTML = '<div class="cfg-empty">无匹配</div>'; return; }
    var html = '';
    cfgFiles.forEach(function (f) {
      var list = rows.filter(function (r) { return r.file === f; });
      if (!list.length) return;
      html += '<details' + (kw ? ' open' : '') + '><summary><b>' + f + '.json</b> <span class="cnt">' + list.length + ' 项</span></summary><table class="cfg-table">';
      list.forEach(function (r) { html += '<tr><td class="p">' + esc(r.path) + '</td><td class="v">' + esc(String(r.value)) + '</td></tr>'; });
      html += '</table></details>';
    });
    box.innerHTML = html;
  }
  document.getElementById('cfg-search').addEventListener('input', function () {
    if (cfgRows) renderConfig(this.value);
  });

  // ── 自动检出（inject.js 的真机差异探针报上来：同源直接调用，postMessage 兜底）──
  var tabDevice = document.getElementById('tab-device');
  function renderRiskHint() {
    var live = Object.keys(risks).filter(function (k) { return risks[k]; });
    var none = document.getElementById('risk-none');
    none.hidden = live.length > 0;
    none.textContent = '页面加载 3 秒后检查两类写法：音频 API、输入事件监听。' + (riskGraceOver ? '暂无命中。' : '正在检查…');
    tabDevice.innerHTML = '真机' + (live.length ? ' <b class="badge warn">' + live.length + '</b>' : '');
  }
  function setRisk(id, text) {
    risks[id] = text || false;
    var box = document.getElementById('risk-list');
    var row = box.querySelector('[data-risk="' + id + '"]');
    if (!text) {
      if (row) box.removeChild(row);
    } else {
      if (!row) {
        row = document.createElement('div');
        row.className = 'risk';
        row.setAttribute('data-risk', id);
        box.insertBefore(row, document.getElementById('risk-none'));
      }
      row.textContent = '⚠ ' + text;
    }
    renderRiskHint();
  }
  function resetRisks() {
    Object.keys(risks).forEach(function (id) { setRisk(id, null); });
    risks = {};
    riskGraceOver = false;
    renderRiskHint();
  }
  // 等宽限期结束再给结论。等的是预览台自己收到的通知，不去读页面里的标志——两个框架的状态分两次读，中间有缝
  function waitRisks(timeout) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() {
        if (riskGraceOver || Date.now() - t0 >= (timeout || 6000)) return resolve(status().risks);
        setTimeout(tick, 50);
      })();
    });
  }

  // ── 日志 ──
  var logsEl = document.getElementById('log-list'), logTab = document.getElementById('tab-log'), logTimer = null;
  var LOG_MAX = 200;
  function pushLog(level, text) {
    logs.push({ t: Date.now(), level: level === 'error' || level === 'warn' ? level : 'log', text: String(text) });
    if (logs.length > LOG_MAX) logs.shift();
    if (!logTimer) logTimer = setTimeout(renderLog, 120); // 合并连续到来的日志，一次重画
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function renderLog() {
    logTimer = null;
    var errs = 0, warns = 0, html = '';
    logs.forEach(function (l) {
      if (l.level === 'error') errs++; else if (l.level === 'warn') warns++;
      var d = new Date(l.t);
      html += '<li class="' + l.level + '"><span class="t">' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '</span>' + esc(l.text) + '</li>';
    });
    logsEl.innerHTML = html;
    logTab.innerHTML = '日志' + (errs ? ' <b class="badge err">' + errs + '</b>' : warns ? ' <b class="badge warn">' + warns + '</b>' : '');
    if (curTab === 'log') panelLog.scrollTop = panelLog.scrollHeight;
  }
  function clearLogs() { logs = []; if (logTimer) { clearTimeout(logTimer); logTimer = null; } renderLog(); return logs.length; }
  document.getElementById('log-clear').addEventListener('click', clearLogs);
  // 页面重载前的收尾：日志、自动检出、调参态都是「本次加载以来」的，新页面从零开始记
  function resetSessionPanels() {
    clearLogs();
    resetRisks();
    lastTuning = null;
  }

  // ── 真机核对清单 ──
  // 预览台只模拟窗口尺寸与安全区。下面这些它验不了，出预览码后必须在真机上逐项操作
  var CHECKLIST = [
    { id: 'input', text: '玩法按钮逐个用手指实点：按住、拖动、连点、快速轻点',
      why: '预览台里走的是鼠标事件；真机只发触摸事件，两边的处理代码不是同一段' },
    { id: 'dialog', text: '每个弹窗开一遍、关一遍；开着时点下层元素不穿透',
      why: '弹窗画在上面 ≠ 输入被它拦住；截图全绿也可能点不动' },
    { id: 'core', text: '核心数值看结果：得分会涨、该扣命的扣命、该结算的结算',
      why: '计数器自增不代表结果可见，要看到画面上的变化' },
    { id: 'audio', text: '首次触摸后出声：BGM 和每个音效都听一遍',
      why: '<audio>、data URI、InnerAudioContext 在真机上不出声，要走 WebAudio 的 decodeAudioData' },
    { id: 'image', text: '包内图片都显示出来；缺图时有回退，不白屏',
      why: '包内图片要用 wx.createImage() 加载；new Image() 在真机上没有加载成功的实证' },
    { id: 'visual', text: '界面没有细接缝、切片线；代码画的按钮没压到图里的线',
      why: '九宫格、分片 drawImage 的接缝是 GPU 光栅化的产物，只在真机可见' },
    { id: 'shape', text: '整屏没有异常留白或裁切，内容不进状态栏、原生按钮和 home 条',
      why: '长屏与小屏形状差异大；竖版内容贴顶排布，不要垂直居中' },
    { id: 'glyph', text: '数字和图标里的 0、易混字形能读出来',
      why: '有的字体把 0 画成方框，单独出现会读成「口」' },
    { id: 'share', text: '分享面板上的字看得清；存图、发笔记都可用',
      why: '浅字压浅底在测试里照样「通过」，只有人眼能判可读' },
    { id: 'fallback', text: '没有云能力的低版本客户端上也能玩：本机排行榜、本机存档',
      why: '云存储与排行榜是内测能力，不能当作唯一依赖' },
    { id: 'perf', text: '不卡顿，游戏速度不随屏幕刷新率变化',
      why: '预览台跑在桌面浏览器上，帧率与性能和手机不可比' }
  ];
  var clDone = {};
  try { clDone = JSON.parse(store(CL_PREFIX + GAME) || '{}') || {}; } catch (e) { clDone = {}; }
  var clList = document.getElementById('cl-list');
  function checklist() {
    var items = CHECKLIST.map(function (c) {
      return { id: c.id, text: c.text, why: c.why, done: !!clDone[c.id] };
    });
    return { title: TITLE, done: items.filter(function (i) { return i.done; }).length, total: items.length, items: items };
  }
  function renderChecklist() {
    var cl = checklist();
    document.getElementById('cl-count').textContent = cl.done + '/' + cl.total;
    clList.innerHTML = cl.items.map(function (i) {
      return '<li class="' + (i.done ? 'done' : '') + '"><input type="checkbox" data-id="' + i.id + '"' + (i.done ? ' checked' : '') + '>'
        + '<span title="' + esc(i.why) + '">' + esc(i.text) + '</span></li>';
    }).join('');
  }
  clList.addEventListener('change', function (e) {
    var id = e.target.getAttribute('data-id');
    if (!id) return;
    setDone(id, e.target.checked);
  });
  function setDone(id, on) {
    if (on) clDone[id] = true; else delete clDone[id];
    store(CL_PREFIX + GAME, JSON.stringify(clDone));
    renderChecklist();
  }
  function check(id, on) {
    var known = CHECKLIST.filter(function (c) { return c.id === id; }).length > 0;
    if (!known) return Promise.reject(new Error('没有这一项：' + id + '（可用：' + CHECKLIST.map(function (c) { return c.id; }).join(' / ') + '）'));
    setDone(id, on === undefined ? true : !!on);
    return Promise.resolve(checklist());
  }
  function resetChecklist() { clDone = {}; store(CL_PREFIX + GAME, '{}'); renderChecklist(); return checklist(); }
  // 汇报文本：提审汇报时贴这一段，代替一句「真机看过了」
  function checklistText() {
    var cl = checklist(), d = new Date();
    var lines = ['真机核对 ' + cl.done + '/' + cl.total + '（' + TITLE + ' · ' + current.name + ' ' + frameW + '×' + frameH + '）· ' +
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())];
    cl.items.forEach(function (i) { lines.push((i.done ? '☑ ' : '☐ ') + i.text); });
    return lines.join('\n');
  }
  document.getElementById('cl-copy').addEventListener('click', function () {
    var text = checklistText();
    var fallback = function () {
      var box = document.getElementById('cl-text');
      box.hidden = false;
      box.value = text;
      box.select();
      flash('浏览器不允许写剪贴板：已选中下方文本，按 Ctrl+C 复制');
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { flash('已复制核对结果（' + checklist().done + '/' + checklist().total + '）'); }, fallback);
    } else fallback();
  });
  document.getElementById('cl-reset').addEventListener('click', function () { resetChecklist(); flash('核对清单已清空'); });

  // ── 坐标换算：页面（游戏）CSS 坐标 → 壳页面坐标。手机框被 transform 缩放过，getBoundingClientRect 给的是缩放后的真实位置 ──
  // ── 片场/演出页读数（stage 能力）──
  // 约定：页面挂 window.__stage = { ready, list(), select(id), tick(t), read() }。
  // 为什么要在壳里代跑：同源 iframe，壳能直接调页面函数；脚本只要一次 evaluate，
  // 不用自己算 iframe 的坐标，也不会漏掉「档位切换后页面重载」这件事。
  function stagePage() {
    var w;
    try { w = frame.contentWindow; } catch (e) { throw new Error('读不到 iframe（跨源？）'); }
    if (!w || !w.__stage) throw new Error('页面没有 window.__stage——不是片场页，或 entry 指错了（当前 ' + ENTRY + '）');
    return w.__stage;
  }
  function stageRead() {
    var st = stagePage();
    var r = st.read ? st.read() : null;
    return { ok: !!st.ready, ready: !!st.ready, entry: ENTRY, errors: (st.errors || []).slice(), read: r };
  }
  function stageSelect(id) {
    var st = stagePage();
    if (typeof st.select !== 'function') throw new Error('片场页没有 select()');
    return { ok: !!st.ready, entry: ENTRY, read: st.select(id) };
  }
  function stageTick(t) {
    var st = stagePage();
    if (typeof st.tick !== 'function') throw new Error('片场页没有 tick()');
    return { ok: !!st.ready, entry: ENTRY, read: st.tick(Number(t)) };
  }
  function stageList() {
    var st = stagePage();
    if (typeof st.list !== 'function') throw new Error('片场页没有 list()');
    return { ok: !!st.ready, entry: ENTRY, clips: st.list() };
  }

  function toPagePoint(x, y) {
    var r = frame.getBoundingClientRect();
    return { x: r.left + x * r.width / frameW, y: r.top + y * r.height / frameH };
  }

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }

  // ── 初始档位（无已存档用第三档 iPhone X，最接近 verify 基准） ──
  var init = current || profiles[2] || profiles[0];
  if (!current) { current = init; store(SS_KEY, JSON.stringify(init)); } // 同步 current：statusText / renderButtons 依赖
  frameW = init.w; frameH = init.h;
  frame.style.width = init.w + 'px';
  frame.style.height = init.h + 'px';
  renderButtons();
  renderChecklist();
  renderRiskHint();
  setTouch(store(TOUCH_KEY) === '1');
  fit();
  var readyPromise = new Promise(function (resolve) {
    var guard = setTimeout(function () { resolve(status()); }, 10000);
    frame.addEventListener('load', function onLoad() { // 首次加载：等 load 事件（脚本都执行完）再判就绪
      frame.removeEventListener('load', onLoad);
      clearTimeout(guard);
      waitReady().then(resolve);
    });
  });
  frame.src = ENTRY; // 档位与触摸开关都已写进 localStorage，iframe 这时才开始加载

  // ── 能力出口：界面按钮与 AI 驱动（drive.mjs / cli.mjs）调的都是这一份 ──
  window.PreviewKit = {
    ready: function () { return readyPromise; },
    status: status,
    profiles: function () { return JSON.parse(JSON.stringify(profiles)); },
    setProfile: setProfile,
    reload: function () { resetSessionPanels(); return reloadPage(); },
    capture: capture,
    clearStorage: clearStorage,
    sampleFps: sampleFps,
    setTouch: setTouch,
    getState: getState,
    setParam: setParam,
    setDifficulty: function (d) { return restartWith('tuning.diff', d, 'difficulty', d); },
    restart: function () { return restartWith('tuning.restart', undefined); },
    getConfig: getConfig,
    searchConfig: searchConfig,
    logs: function () { return logs.slice(); },
    clearLogs: clearLogs,
    risks: function () { return status().risks; },
    waitRisks: waitRisks,
    checklist: checklist,
    check: check,
    resetChecklist: resetChecklist,
    checklistText: checklistText,
    setTab: setTab,
    toPagePoint: toPagePoint,
    // 片场（演出预览）读数：页面挂 window.__stage 才有，否则抛错说明原因
    stageRead: stageRead,
    stageSelect: stageSelect,
    stageTick: stageTick,
    stageList: stageList
  };
})();
