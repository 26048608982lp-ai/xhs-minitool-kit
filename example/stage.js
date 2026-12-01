// stage.js — 片场类页面的最小夹具（preview-kit 自测用）。
// 不引 inject.js：验证「页面没有 __DEV_INFO 时，壳与驱动怎么处理」。
// 契约与真实片场一致：window.__stage = { ready, errors, list(), select(id), tick(t), read() }。
(function () {
  'use strict'
  var W = Math.round(innerWidth) || 375, H = Math.round(innerHeight) || 812
  var cvs = document.getElementById('gl')
  cvs.width = W; cvs.height = H
  var g = cvs.getContext('2d')

  var CLIPS = [
    { id: 'vfx:ring', kind: 'vfx', label: '乾坤圈', duration: 2.0, loop: false },
    { id: 'rig:attack', kind: 'rig', label: '攻击', duration: 1.1, loop: false },
    { id: 'camera:cast', kind: 'camera', label: '施法推镜', duration: 1.4, loop: false },
    { id: 'audio:ring', kind: 'audio', label: '乾坤圈四拍', duration: 1.5, loop: false }
  ]
  var evals = {
    vfx: function (t) { return { live: t < 1.9 ? 1 : 0, scraps: t > 0.7 ? Math.round(72 * Math.max(0, 1 - (t - 0.7) / 1.1)) : 0 } },
    rig: function (t) { return { subjects: 1, chestRotX: +Math.sin(t * 3).toFixed(4) } },
    camera: function (t) { return { punch: +(0.05 * Math.sin(t * 2)).toFixed(4), shake: t > 0.6 ? 3.5 : 0 } },
    audio: function (t) { return { fired: t >= 0.73 ? 1 : 0 } }
  }

  var state = { ready: false, errors: [], clip: 'vfx:ring', t: 0 }
  var cur = CLIPS[0]

  function read() {
    return {
      t: +state.t.toFixed(3), clip: cur.id, kind: cur.kind, total: cur.duration,
      probe: evals[cur.kind](state.t),
      draws: 1, tris: 2, textures: 1,
      viewport: { w: W, h: H, dpr: Math.min(devicePixelRatio || 1, 1.5), innerW: Math.round(innerWidth), innerH: Math.round(innerHeight) },
      errors: state.errors.slice()
    }
  }
  function draw() {
    g.fillStyle = '#E8DCC6'; g.fillRect(0, 0, W, H)
    g.fillStyle = '#1F1B17'; g.font = '700 16px sans-serif'
    g.fillText(cur.label + '  t=' + state.t.toFixed(2) + 's', 16, 32)
    // 一个跟着 t 走的方块——截图能看出「帧真的变了」
    var x = 20 + (W - 60) * Math.min(1, state.t / cur.duration)
    g.fillStyle = '#C7352B'; g.fillRect(x, H / 2 - 20, 40, 40)
  }
  state.list = function () { return CLIPS.map(function (c) { return { id: c.id, kind: c.kind, label: c.label, duration: c.duration, loop: c.loop } }) }
  state.select = function (id) {
    for (var i = 0; i < CLIPS.length; i++) if (CLIPS[i].id === id) cur = CLIPS[i]
    state.clip = cur.id; draw(); return read()
  }
  state.tick = function (t) { state.t = Math.max(0, Number(t) || 0); draw(); return read() }
  state.read = read
  draw()
  state.ready = true
  window.__stage = state
})()
