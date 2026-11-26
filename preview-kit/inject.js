// inject.js — window.xhs mock 注入器（仅本地预览用，不进 zip）
// 在 game-dev.html 中位于游戏脚本之前执行，让 XhsBridge.init 走 9.49+ 线上同款路径：
//   xhs-bridge 版本探测同步读 xhs.launchOptions.miniToolEnv.buildVersion（7 位格式，floor(bv/1000)>=9490），
//   再经 miniTool.getWindowInfo 取安全区/窗口真值 —— 本地不再走 fallback 44 降级分支。
// 档位来源：壳（dev.html）写入 localStorage.__dev_profile；直接打开 game-dev.html 时用第一档。
// 壳内增强（v4，只在预览壳的 iframe 里生效；不经壳直接打开的页面行为不变）：
//   控制台镜像    页面的 console 输出与未捕获错误转发给壳的「日志」面板
//   真机差异探针  检出桌面预览里正常、真机上会出问题的写法（音频 API、只监听鼠标），转给壳的「真机」面板
//   触摸模拟      壳的「触摸」开关打开时，把鼠标操作合成为 touch 事件，走页面的触摸分支
(function () {
  'use strict';

  var KEY = '__dev_profile';
  var TOUCH_KEY = '__dev_touch';
  var framed = window.top !== window.self;
  var sim = false; // 触摸模拟当前是否开着
  var p = null;
  var framesPainted = 0; // 页面出过的帧数（下面的 rAF 计数，满 3 停）
  try { p = JSON.parse(window.localStorage.getItem(KEY) || 'null'); } catch (e) { p = null; }
  // 裸开 game-dev.html（无壳、无已存档位）：mock 档位无法与真实视口对齐（canvas 用 innerWidth、
  // 安全区用档位值），会产生误导性的错配布局——跳过 mock 走线上降级路径，与直接开 index.html 等效
  if (!p && !framed) {
    console.warn('[dev-inject] 裸页无档位：跳过 mock（走降级路径）。请经预览壳打开，或先在壳中选一次档位');
    return;
  }
  if (!p || !p.w) p = (window.__DEV_PROFILES && window.__DEV_PROFILES[0]) || null;
  if (!p) { console.warn('[dev-inject] 无档位可用（profiles.js 未加载？）'); return; }

  // 1) DPR 覆盖：GameEngine 构造时读一次 devicePixelRatio 决定 canvas 物理分辨率
  try {
    Object.defineProperty(window, 'devicePixelRatio', { value: p.dpr, configurable: true });
  } catch (e) { /* 覆盖失败则沿用系统 DPR，仅清晰度略异 */ }

  // 2) 平台 mock：只挂本方案范围（窗口/安全区）；Storage/分享等一律不挂——
  //    xhs-bridge 全判空自动降级到 localStorage，与线上低版本客户端行为一致
  window.xhs = {
    launchOptions: { miniToolEnv: { buildVersion: 9510000 } },
    miniTool: {
      getWindowInfo: function () {
        return Promise.resolve({
          windowWidth: p.w,
          windowHeight: p.h,
          statusBarHeight: p.statusBar,
          safeArea: {
            left: 0, top: p.statusBar, right: p.w, bottom: p.h - p.safeBottom,
            width: p.w, height: p.h - p.statusBar - p.safeBottom
          },
          menuButtons: {
            back:  { bottom: p.menuBottom },
            me:    { bottom: p.menuBottom },
            share: { bottom: p.menuBottom }
          }
        });
      }
    }
  }

  // 3) 安全区可视化：红条标出被原生 UI 遮挡的区域（不挡操作）
  function drawOverlay() {
    if (!document.body) return;
    function bar(cls, top, height, label) {
      var el = document.createElement('div');
      el.setAttribute('style',
        'position:fixed;left:0;width:100%;pointer-events:none;z-index:2147483647;' +
        'background:rgba(255,0,0,.28);border:1px dashed rgba(255,0,0,.75);' +
        'box-sizing:border-box;color:#fff;font:10px sans-serif;display:flex;' +
        'align-items:center;justify-content:center;overflow:hidden;' + cls);
      el.style.top = top + 'px';
      el.style.height = Math.max(height, 0) + 'px';
      el.textContent = label;
      document.body.appendChild(el);
    }
    var safeTop = Math.max(p.statusBar, p.menuBottom + 8); // xhs-bridge 的避让取法
    bar('', 0, safeTop, '状态栏+原生按钮 ' + safeTop + 'px');
    bar('', p.h - p.safeBottom, p.safeBottom, p.safeBottom > 0 ? 'home 条 ' + p.safeBottom + 'px' : '');
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', drawOverlay);
  } else {
    drawOverlay();
  }

  // 4) 控制台探针：验证 V1/V2 用
  //    XhsBridge.layout.safeTop 应 = max(statusBar, menuBottom+8)，且 ≠ 44 fallback
  //    wx.getSystemInfoSync().windowWidth 应 = p.w；devicePixelRatio 应 = p.dpr
  window.__DEV_INFO = {
    profile: p,
    expected: { safeTop: Math.max(p.statusBar, p.menuBottom + 8), safeBottom: p.safeBottom },
    actual: function () {
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        layout: window.XhsBridge ? JSON.parse(JSON.stringify(window.XhsBridge.layout)) : null,
        sysInfo: (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null
      };
    },
    touchSim: function () { return sim; },
    risksDone: function () { return risksDone; }, // 真机差异探针是否已下结论（页面加载 3 秒后）
    frames: function () { return framesPainted; } // 页面自己出过的帧数（见下）
  };
  // 首帧标记：本文件先于游戏脚本执行，这里排的 rAF 回调按登记顺序先跑——第二个回调执行时，
  // 游戏排在首帧的回调已经跑过（不少游戏在首帧绘制时才登记按钮、摆好布局）。
  // 壳的就绪判定读它：实测壳页面自己的帧和 iframe 的帧并不同步，在壳里数两帧不等页面画出来了
  function countFrames() { framesPainted++; if (framesPainted < 3) requestAnimationFrame(countFrames); }
  requestAnimationFrame(countFrames);
  console.log('[dev-inject] 档位 =', p.name || p.id, p.w + 'x' + p.h + '@' + p.dpr);

  // ══════ v4 壳内增强：以下三项只在预览壳的 iframe 里启用 ══════
  // 顺序有讲究：先接管 console（后两项的提示要经它进「日志」），探针的监听统计要排在最后（不统计本文件自己注册的监听）
  if (framed) {
    mirrorConsole();
    setupTouchSim();
    probeRisks();
  }

  function post(type, payload) {
    var msg = { src: 'dev-inject', type: type, payload: payload };
    try {
      // 同源时直接调壳的处理函数，同步送达。postMessage 是异步投递的：脚本在操作后立刻读壳的日志会读不到
      //（实测点击后马上读是 0 条、隔 300ms 才是 1 条）。壳不在（被别的页面嵌套）时退回 postMessage
      if (window.parent && typeof window.parent.__devInject === 'function') window.parent.__devInject(msg);
      else window.parent.postMessage(msg, '*');
    } catch (e) { /* 壳正在重载或已关闭 */ }
  }

  // ── 控制台镜像 ──
  function fmtArg(a) {
    if (a instanceof Error) {
      var where = a.stack ? String(a.stack).split('\n')[1] : '';
      return a.name + ': ' + a.message + (where ? '\n    ' + where.replace(/^\s+/, '') : '');
    }
    if (a && typeof a === 'object') { try { return JSON.stringify(a); } catch (e) { return String(a); } }
    return String(a);
  }
  function mirrorConsole() {
    var LOG_PER_SEC = 30, logWindowStart = 0, logCount = 0;
    ['error', 'warn', 'log'].forEach(function (level) {
      var orig = console[level];
      if (typeof orig !== 'function') return;
      console[level] = function () {
        if (level === 'log') {
          // log 级限流：逐帧打印的页面不至于把预览台刷爆（error / warn 不限）。先限流再格式化——大对象 JSON 化本身就贵
          var now = Date.now();
          if (now - logWindowStart >= 1000) { logWindowStart = now; logCount = 0; }
          if (logCount > LOG_PER_SEC) return orig.apply(console, arguments);
          logCount++;
          if (logCount === LOG_PER_SEC + 1) {
            post('log', { level: 'log', text: '（log 过密，这一秒剩下的不显示）' });
          } else {
            post('log', { level: 'log', text: Array.prototype.map.call(arguments, fmtArg).join(' ').slice(0, 600) });
          }
          return orig.apply(console, arguments);
        }
        post('log', { level: level, text: Array.prototype.map.call(arguments, fmtArg).join(' ').slice(0, 600) });
        return orig.apply(console, arguments);
      };
    });
    window.addEventListener('error', function (ev) {
      if (!ev.message) return; // 资源加载失败的 error 事件没有 message（如图片 404），不算脚本错误
      post('log', { level: 'error', text: '未捕获：' + ev.message + (ev.filename ? '（' + ev.filename.split('/').pop() + ':' + ev.lineno + '）' : '') });
    });
    window.addEventListener('unhandledrejection', function (ev) {
      var r = ev.reason;
      post('log', { level: 'error', text: '未处理的 Promise 拒绝：' + (r instanceof Error ? r.name + ': ' + r.message : String(r)) });
    });
  }

  // ── 触摸模拟 ──
  // 做法：capture 阶段先于页面拿到鼠标事件，按命中元素合成 Touch / TouchEvent 派发（冒泡到 window，
  // 与真机触摸走同一条 DOM 路径），再把原鼠标事件吞掉。只合成单指；力度与接触半径是常量，未按真机标定。
  // 不合成兼容鼠标事件：真机上 canvas 的 touchstart 调了 preventDefault 就没有。
  var pressing = false, lastTouch = null;
  function setupTouchSim() {
    if (typeof window.Touch !== 'function' || typeof window.TouchEvent !== 'function') {
      console.warn('[dev-inject] 当前浏览器不支持合成 Touch 事件，壳的「触摸」开关无效（请用 Chrome / Edge）');
      return;
    }
    function dispatch(type, ev, active) {
      // Touch 的 target 必须是元素；鼠标事件的目标偶尔会是文档本身，这时退到根元素
      var el = ev.target && ev.target.nodeType === 1 ? ev.target : document.documentElement;
      var t = new Touch({ identifier: 1, target: el, clientX: ev.clientX, clientY: ev.clientY,
        force: 1, radiusX: 10, radiusY: 10 });
      var live = active ? [t] : [];
      el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, composed: true,
        touches: live, targetTouches: live, changedTouches: [t] }));
      return t;
    }
    function swallow(ev) { ev.preventDefault(); ev.stopPropagation(); }
    function cancelPress() {
      if (!pressing) return;
      pressing = false;
      if (lastTouch) lastTouch.target.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true, cancelable: true,
        touches: [], targetTouches: [], changedTouches: [lastTouch] }));
    }
    function setSim(on) {
      if (on === sim) return;
      sim = on;
      if (!sim) cancelPress();
      console.log('[dev-inject] 触摸模拟' + (sim ? '开：鼠标操作转成 touch 事件' : '关：恢复鼠标事件'));
    }
    sim = touchSimEnabled();
    window.addEventListener('mousedown', function (ev) {
      if (!sim || ev.button !== 0) return;
      pressing = true;
      lastTouch = dispatch('touchstart', ev, true);
      swallow(ev);
    }, true);
    window.addEventListener('mousemove', function (ev) {
      if (!sim || !pressing) return;
      lastTouch = dispatch('touchmove', ev, true);
      swallow(ev);
    }, true);
    window.addEventListener('mouseup', function (ev) {
      if (!sim || !pressing) return;
      pressing = false;
      dispatch('touchend', ev, false);
      swallow(ev);
    }, true);
    window.addEventListener('click', function (ev) { if (sim) swallow(ev); }, true);
    // 按住时鼠标移出 iframe 或窗口失焦，收不到 mouseup：补一个 touchcancel，免得页面的「按住」标志卡死
    window.addEventListener('mouseout', function (ev) { if (sim && !ev.relatedTarget) cancelPress(); });
    window.addEventListener('blur', function () { if (sim) cancelPress(); });
    window.addEventListener('message', function (e) {
      var m = e.data;
      if (m && m.src === 'dev-shell' && m.type === 'touch.set') setSim(m.payload === true);
    });
  }
  function touchSimEnabled() {
    try { return window.localStorage.getItem(TOUCH_KEY) === '1'; } catch (e) { return false; }
  }

  // ── 真机差异探针：确定性判据——看「调用了什么 API / 注册了什么监听」，不看画面 ──
  var risks = {};
  var risksDone = false; // 3 秒宽限期满、输入监听查过之后置 true——在此之前「暂无命中」还不算结论
  function setRisk(id, text) {
    if (!text) {
      if (!risks[id]) return;
      risks[id] = false;
      post('risk', { id: id, text: null });
      return;
    }
    if (risks[id]) return;
    risks[id] = true;
    post('risk', { id: id, text: text });
    console.warn('[真机风险] ' + text);
  }
  function probeRisks() {
    // ① 音频写法：<audio> / new Audio() —— 桌面上能响，真机上不出声
    var NativeAudio = window.Audio;
    function noteAudio() {
      setRisk('audio', '用了 <audio> 或 new Audio()：真机上不出声，BGM 与音效要走 WebAudio 的 decodeAudioData');
    }
    if (typeof NativeAudio === 'function') {
      var canConstruct = typeof Reflect === 'object' && typeof Reflect.construct === 'function';
      var ProbeAudio = function () {
        noteAudio();
        // 照原生构造器的语义转发。new.target 指向谁，造出来的元素就属于谁——
        // class X extends Audio 的实例仍然是 X 的实例；不带 new 调用时交给原生去处理
        if (typeof new.target === 'undefined') return NativeAudio.apply(this, arguments);
        if (canConstruct) return Reflect.construct(NativeAudio, arguments, new.target);
        var args = [null];
        for (var i = 0; i < arguments.length; i++) args.push(arguments[i]);
        return new (Function.prototype.bind.apply(NativeAudio, args))();
      };
      ProbeAudio.prototype = NativeAudio.prototype;
      window.Audio = ProbeAudio;
    }
    var createElement = document.createElement.bind(document);
    document.createElement = function (tag) {
      var el = createElement(tag);
      if (String(tag).toLowerCase() === 'audio') noteAudio();
      return el;
    };
    document.addEventListener('DOMContentLoaded', function () {
      if (document.getElementsByTagName('audio').length) noteAudio();
    });

    // ② 输入监听：注册了鼠标监听、却没有任何触摸或 pointer 监听 —— 真机没有鼠标，页面会点不动
    var TOUCH_TYPES = ['touchstart', 'touchend', 'touchcancel', 'pointerdown'];
    var MOUSE_TYPES = ['mousedown', 'mouseup', 'click'];
    var ALL_TYPES = TOUCH_TYPES.concat(MOUSE_TYPES);
    var listened = {};
    var bootGraceOver = false, checkTimer = null;
    function checkInput() {
      var hasTouch = TOUCH_TYPES.some(function (t) { return listened[t]; });
      var hasMouse = MOUSE_TYPES.some(function (t) { return listened[t]; });
      if (hasMouse && !hasTouch) {
        // 启动头 3 秒只撤销不报：有的页面等资产预载完才绑定输入
        if (bootGraceOver) setRisk('input', '只注册了鼠标事件监听，没有触摸或 pointer 监听：真机没有鼠标，页面会点不动');
      } else {
        setRisk('input', null);
      }
    }
    var addEventListener = EventTarget.prototype.addEventListener;
    var injected = false; // 自动化工具正在往页面里挂它自己的监听——不能算成页面自己的
    EventTarget.prototype.addEventListener = function (type) {
      var name = String(type);
      var added = addEventListener.apply(this, arguments);
      // Playwright 驱动页面时会往 window 上挂一整套输入监听（含 touchstart / pointerdown），以它自己的一个标记事件打头。
      // 不排除的话，「只监听鼠标」的页面会被当成有触摸监听而漏报——驱动库一接上，检出结果就时对时错
      if (name === '__playwright_global_listeners_check__') {
        injected = true;
        Promise.resolve().then(function () { injected = false; }); // 它的监听在同一段同步代码里一口气挂完
      } else if (!injected) {
        listened[name] = true;
        if (ALL_TYPES.indexOf(name) >= 0 && !checkTimer) {
          checkTimer = setTimeout(function () { checkTimer = null; checkInput(); }, 250);
        }
      }
      return added;
    };
    // 宽限期过后通知预览台一声：驱动库等结论时等的是预览台自己收到的这个通知，不是回来读页面里的标志
    setTimeout(function () { bootGraceOver = true; checkInput(); risksDone = true; post('riskGraceOver', true); }, 3000);
  }
})();
