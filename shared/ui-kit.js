// ui-kit.js — 小程序 UI 反馈组件的 Web 实现（toast/modal/loading/actionSheet）
// 零依赖、ES2017/Chrome 61 兼容；供 wx-api-shim.js 调用，也可直接使用。
// 所有 API 返回 Promise（回调适配在 wx-api-shim 层做，本层不管回调风格）。
// 样式挂载：首次调用时向 <head> 注入 <style>（样式内联合规——容器允许 <style>）。
var UiKit = (function (global) {
  'use strict';

  // 🔴 z 阶梯必须高于业务弹窗层（2026-11-10 真机"无响应"第二层根因）：源 app 的
  // showModal/showToast 是微信原生层，永远在页面弹窗之上；源 wxss 弹窗遮罩统一
  // var(--z-overlay)=10000（app.wxss 阶梯：float 1000 < overlay 10000 < overlay-top 10100），
  // 本层旧值 9000~9200 全被压在下面——页面弹窗打开时调 showConfirm（模板应用等
  // 弹窗内确认流）确认框被遮罩盖住 = 用户可见的"点了没反应"。
  // 对齐微信语义：原生反馈层恒置顶 → 全部升到 overlay-top 之上。
  var Z = { toast: 11000, modal: 11100, sheet: 11100, loading: 11200 };

  function el(tag, cls, text) {
    var e = global.document.createElement(tag);
    if (cls) { e.className = cls; }
    if (text !== undefined) { e.textContent = text; }
    return e;
  }

  function injectStyles() {
    if (global.document.getElementById('uikit-styles')) { return; }
    var css = ''
      + '.uk-toast{position:fixed;left:50%;bottom:20%;transform:translateX(-50%);max-width:80vw;'
      + 'padding:12px 20px;border-radius:10px;background:rgba(0,0,0,.75);color:#fff;font-size:14px;'
      + 'line-height:1.5;text-align:center;z-index:' + Z.toast + ';transition:opacity .2s;}'
      + '.uk-toast-icon{display:flex;align-items:center;justify-content:center;width:44px;height:44px;'
      + 'margin:0 auto 8px;border-radius:50%;background:#fff;}'
      // 对勾/叉用纯 CSS 绘制（内嵌 SVG 的 xmlns URL 会被合规扫描判为外部地址）
      + '.uk-toast-icon .uk-tick{display:block;width:18px;height:9px;border-left:4px solid #10a64a;'
      + 'border-bottom:4px solid #10a64a;transform:rotate(-45deg) translate(1px,-2px);}'
      + '.uk-toast-err .uk-tick{width:20px;height:20px;border:0;transform:none;position:relative;}'
      + '.uk-toast-err .uk-tick::before,.uk-toast-err .uk-tick::after{content:"";position:absolute;'
      + 'left:50%;top:50%;width:4px;height:24px;border-radius:2px;background:#e64340;'
      + 'transform:translate(-50%,-50%) rotate(45deg);}'
      + '.uk-toast-err .uk-tick::after{transform:translate(-50%,-50%) rotate(-45deg);}'
      + '.uk-mask{position:fixed;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.5);z-index:' + Z.modal + ';}'
      + '.uk-modal{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:78vw;max-width:320px;'
      + 'border-radius:14px;background:#fff;z-index:' + (Z.modal + 1) + ';overflow:hidden;}'
      + '.uk-modal-title{padding:22px 24px 0;text-align:center;font-size:17px;font-weight:600;color:#111;}'
      + '.uk-modal-body{padding:12px 24px 22px;text-align:center;font-size:14px;line-height:1.6;color:#666;white-space:pre-wrap;}'
      + '.uk-modal-btns{display:flex;border-top:1px solid #eee;}'
      + '.uk-modal-btns button{flex:1;height:48px;border:0;background:#fff;font-size:16px;cursor:pointer;}'
      + '.uk-modal-btns .uk-cancel{color:#666;border-right:1px solid #eee;}'
      + '.uk-modal-btns .uk-confirm{color:#576b95;font-weight:600;}'
      + '.uk-sheet{position:fixed;left:0;right:0;bottom:0;background:#fff;border-radius:14px 14px 0 0;'
      + 'z-index:' + (Z.sheet + 1) + ';padding-bottom:env(safe-area-inset-bottom);}'
      + '.uk-sheet-item{height:52px;line-height:52px;text-align:center;font-size:16px;color:#333;'
      + 'border-bottom:1px solid #f2f2f2;cursor:pointer;}'
      + '.uk-sheet-item:active{background:#f7f7f7;}'
      + '.uk-sheet-cancel{height:52px;line-height:52px;text-align:center;font-size:16px;color:#666;cursor:pointer;margin-top:8px;background:#f7f7f7;}'
      + '.uk-loading{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:' + Z.loading + ';'
      + 'width:110px;padding:18px 0;border-radius:12px;background:rgba(0,0,0,.75);text-align:center;}'
      + '.uk-loading-spin{width:32px;height:32px;margin:0 auto 8px;border-radius:50%;'
      + 'border:3px solid rgba(255,255,255,.3);border-top-color:#fff;animation:uk-rot .8s linear infinite;}'
      + '@keyframes uk-rot{to{transform:rotate(360deg)}}'
      + '.uk-loading-txt{font-size:13px;color:#fff;line-height:1.4;padding:0 8px;}'
      + '.uk-picker-head{display:flex;align-items:center;justify-content:space-between;height:48px;'
      + 'padding:0 16px;border-bottom:1px solid #eee;}'
      + '.uk-picker-btn{font-size:16px;color:#576b95;cursor:pointer;padding:8px;}'
      + '.uk-picker-title{font-size:15px;color:#333;font-weight:600;}'
      + '.uk-picker-cols{display:flex;padding:16px;}'
      + '.uk-picker-cols select{-webkit-flex:1;flex:1;height:44px;font-size:16px;margin:0 6px;'
      + 'border:1px solid #e5e5e5;border-radius:8px;background:#fff;color:#333;padding:0 8px;}'
      + '.uk-fade-out{opacity:0;}';
    var style = el('style');
    style.id = 'uikit-styles';
    style.textContent = css;
    global.document.head.appendChild(style);
  }

  var toastTimer = null;
  var toastEl = null;

  // toast({ title, icon: 'success'|'error'|'none', duration=1500, mask })
  function toast(opts) {
    injectStyles();
    var o = opts || {};
    if (toastEl && toastEl.parentNode) { toastEl.parentNode.removeChild(toastEl); }
    if (toastTimer) { global.clearTimeout(toastTimer); }
    toastEl = el('div', 'uk-toast' + (o.icon === 'error' ? ' uk-toast-err' : ''));
    if (o.icon === 'success' || o.icon === 'error') {
      var icon = el('span', 'uk-toast-icon');
      icon.appendChild(el('i', 'uk-tick'));
      toastEl.appendChild(icon);
    }
    toastEl.appendChild(el('span', null, o.title || ''));
    global.document.body.appendChild(toastEl);
    return new Promise(function (resolve) {
      toastTimer = global.setTimeout(function () {
        if (toastEl && toastEl.parentNode) { toastEl.parentNode.removeChild(toastEl); }
        resolve();
      }, o.duration || 1500);
    });
  }

  // modal({ title, content, showCancel=true, confirmText='确定', cancelText='取消' })
  // resolve({ confirm: bool, cancel: bool })
  function modal(opts) {
    injectStyles();
    var o = opts || {};
    var mask = el('div', 'uk-mask');
    var box = el('div', 'uk-modal');
    if (o.title) { box.appendChild(el('div', 'uk-modal-title', o.title)); }
    box.appendChild(el('div', 'uk-modal-body', o.content || ''));
    var btns = el('div', 'uk-modal-btns');
    var done = false;
    var settle = null;
    function close(res) {
      if (done) { return; }
      done = true;
      global.document.body.removeChild(mask);
      global.document.body.removeChild(box);
      if (settle) { settle(res); }
    }
    var p = new Promise(function (resolve) {
      settle = resolve;
      if (o.showCancel !== false) {
        var cancel = el('button', 'uk-cancel', o.cancelText || '取消');
        cancel.addEventListener('click', function () { close({ confirm: false, cancel: true }); });
        btns.appendChild(cancel);
      }
      var confirm = el('button', 'uk-confirm', o.confirmText || '确定');
      confirm.addEventListener('click', function () { close({ confirm: true, cancel: false }); });
      btns.appendChild(confirm);
    });
    box.appendChild(btns);
    global.document.body.appendChild(mask);
    global.document.body.appendChild(box);
    // 微信 showModal 点击蒙层不关闭（区别于 actionSheet 可点蒙层取消），此处对齐
    return p;
  }

  // actionSheet({ itemList: [..6], itemColor }) resolve({ tapIndex }) / cancel reject
  function actionSheet(opts) {
    injectStyles();
    var o = opts || {};
    var mask = el('div', 'uk-mask');
    var sheet = el('div', 'uk-sheet');
    var done = false;
    var onOk = null;
    var onFail = null;
    function close(ok, arg) {
      if (done) { return; }
      done = true;
      global.document.body.removeChild(mask);
      global.document.body.removeChild(sheet);
      if (ok && onOk) { onOk(arg); }
      if (!ok && onFail) { onFail(arg); }
    }
    var p = new Promise(function (resolve, reject) {
      onOk = resolve;
      onFail = reject;
      (o.itemList || []).slice(0, 6).forEach(function (item, i) {
        var row = el('div', 'uk-sheet-item', item);
        if (o.itemColor) { row.style.color = o.itemColor; }
        row.addEventListener('click', function () { close(true, { tapIndex: i }); });
        sheet.appendChild(row);
      });
      var cancel = el('div', 'uk-sheet-cancel', '取消');
      cancel.addEventListener('click', function () {
        close(false, { errMsg: 'actionSheet:fail cancel' });
      });
      sheet.appendChild(cancel);
    });
    global.document.body.appendChild(mask);
    global.document.body.appendChild(sheet);
    mask.addEventListener('click', function () { close(false, { errMsg: 'actionSheet:fail cancel' }); });
    return p;
  }

  // loading({ title, mask }) —— 单例：重复调用覆盖文案，hideLoading 关闭
  var loadingEl = null;
  function loading(opts) {
    injectStyles();
    var o = opts || {};
    if (!loadingEl) {
      loadingEl = el('div', 'uk-loading');
      loadingEl.appendChild(el('div', 'uk-loading-spin'));
      loadingEl.appendChild(el('div', 'uk-loading-txt'));
      global.document.body.appendChild(loadingEl);
    }
    loadingEl.lastChild.textContent = o.title || '加载中';
  }

  function hideLoading() {
    if (loadingEl && loadingEl.parentNode) {
      loadingEl.parentNode.removeChild(loadingEl);
      loadingEl = null;
    }
  }

  // ============ wx <picker mode="date"> 的 Web 模拟（2026-11-10 B1 修复） ============
  // 日期选择层：三列原生 select（年/月/日）+ 取消/确定；Promise resolve 'YYYY-MM-DD'
  // （取消 resolve null）。start/end/value 均为 'YYYY-MM-DD'；年/月联动钳制选项在
  // [start, end] 区间内。Chrome 61 兼容：select 原生控件（无滚轮物理），无 ES2017+ 语法。
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || ''));
    if (!m) return null;
    var d = { y: +m[1], m: +m[2], d: +m[3] };
    var dt = new global.Date(d.y, d.m - 1, d.d);
    if (dt.getFullYear() !== d.y || dt.getMonth() !== d.m - 1 || dt.getDate() !== d.d) return null;
    return d;
  }
  function daysInMonth(y, m) { return new global.Date(y, m, 0).getDate(); }

  function fillSel(sel, from, to, picked, unit) {
    while (sel.firstChild) { sel.removeChild(sel.firstChild); }
    if (picked < from) { picked = from; }
    if (picked > to) { picked = to; }
    for (var v = from; v <= to; v++) {
      var opt = global.document.createElement('option');
      opt.value = String(v);
      opt.textContent = String(v) + unit;
      sel.appendChild(opt);
    }
    sel.value = String(picked);
  }

  function datePicker(opts) {
    injectStyles();
    var o = opts || {};
    var today = parseYmd(function () {
      var d = new global.Date();
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }());
    var start = parseYmd(o.start);
    var end = parseYmd(o.end);
    var cur = parseYmd(o.value) || today;
    // 钳进 [start, end]（字符串序比较对补零串即日期序）
    function ymd(d) { return d.y + '-' + pad2(d.m) + '-' + pad2(d.d); }
    if (start && ymd(cur) < ymd(start)) { cur = start; }
    if (end && ymd(cur) > ymd(end)) { cur = end; }

    var mask = el('div', 'uk-mask');
    mask.style.zIndex = String(11300);
    var sheet = el('div', 'uk-sheet');
    sheet.style.zIndex = String(11301);
    var head = el('div', 'uk-picker-head');
    var cancel = el('div', 'uk-picker-btn', '取消');
    head.appendChild(cancel);
    head.appendChild(el('div', 'uk-picker-title', o.title || '选择日期'));
    var ok = el('div', 'uk-picker-btn', '确定');
    head.appendChild(ok);

    var cols = el('div', 'uk-picker-cols');
    var selY = el('select'), selM = el('select'), selD = el('select');
    cols.appendChild(selY); cols.appendChild(selM); cols.appendChild(selD);
    sheet.appendChild(head);
    sheet.appendChild(cols);

    var done = false;
    var settle = null;
    function close(res) {
      if (done) { return; }
      done = true;
      global.document.body.removeChild(mask);
      global.document.body.removeChild(sheet);
      if (settle) { settle(res); }
    }
    var p = new global.Promise(function (resolve) { settle = resolve; });

    var yearFrom = start ? start.y : cur.y - 100;
    var yearTo = end ? end.y : cur.y + 100;
    function refillMonths(keep) {
      var y = +selY.value;
      var mFrom = (start && start.y === y) ? start.m : 1;
      var mTo = (end && end.y === y) ? end.m : 12;
      fillSel(selM, mFrom, mTo, keep || cur.m, '月');
      refillDays();
    }
    function refillDays(keep) {
      var y = +selY.value;
      var m = +selM.value;
      var dFrom = (start && start.y === y && start.m === m) ? start.d : 1;
      var dTo = (end && end.y === y && end.m === m) ? end.d : daysInMonth(y, m);
      fillSel(selD, dFrom, dTo, keep || cur.d, '日');
    }
    fillSel(selY, yearFrom, yearTo, cur.y, '年');
    refillMonths();
    selY.addEventListener('change', function () { refillMonths(); });
    selM.addEventListener('change', function () { refillDays(); });

    cancel.addEventListener('click', function () { close(null); });
    mask.addEventListener('click', function () { close(null); });
    ok.addEventListener('click', function () {
      close((+selY.value) + '-' + pad2(+selM.value) + '-' + pad2(+selD.value));
    });
    global.document.body.appendChild(mask);
    global.document.body.appendChild(sheet);
    return p;
  }

  // wx-picker 打开入口（wxml-runtime fireHandlers 委托路径调用，2026-11-10）：
  // 🔴 不能用元素级 addEventListener——运行时事件统一绑在 section 根的捕获阶段
  // （bindEvents 第三参 true），祖先 catchtap 的 stopPropagation 会在事件到达
  // 目标前截杀一切直接监听（实证：baby-birthday-dialog 的 catchtap=preventClose
  // 使 picker 点击层全灭）。确认后写 el.value 并派发 change，运行时事件委托把
  // detail.value 送回 bindchange（wx 语义：取消不派发 change）
  function __pickerOpen(pk) {
    // 🔴 无 mode 属性时微信默认是 selector（不是 date）——2026-11-11 V2.5.4 拒审根因：
    // 默认写成 date 使批量底栏「移动分类/移动位置」（无 mode 的 selector 用法）被
    // 日期层劫持 = 审核口径「页面按钮无法点击」。当前仅实现 date；selector 维持
    // V2.5.3 过审基线的 no-op（批量移动为既有不可用功能，见验收记录遗留段）。
    var mode = pk.getAttribute('mode') || 'selector';
    if (mode !== 'date') { return; }
    var val = pk.value;
    if (val == null || val === '') { val = pk.getAttribute('value') || ''; }
    datePicker({
      value: val,
      start: pk.getAttribute('start') || '',
      end: pk.getAttribute('end') || ''
    }).then(function (result) {
      if (result === null) { return; }
      try { pk.value = result; } catch (e) { /* 只读宿主容错 */ }
      pk.dispatchEvent(new global.Event('change', { bubbles: true }));
    });
  }

  var kit = {
    toast: toast,
    modal: modal,
    actionSheet: actionSheet,
    loading: loading,
    hideLoading: hideLoading,
    datePicker: datePicker,
    __pickerOpen: __pickerOpen
  };

  global.UiKit = kit;
  return kit;
})(typeof window !== 'undefined' ? window : this);

export default UiKit;
