/*!
 * TabCraft — マルチエフェクター (音色の調整)
 *
 * 再生音にギター用エフェクトをかけるアドオン。既存アプリ (dist/app.bundle.min.js) には手を加えません。
 *
 * しくみ: このファイルはアプリ本体より先に読み込まれ、window.AudioContext を差し替えます。
 * 差し替えた AudioContext は `destination` (スピーカー) の代わりにエフェクトチェーンの入口を返すので、
 * アプリの再生音 (通常再生・ループ・集中練習) はすべて次の順でエフェクトを通ってから鳴ります。
 *
 *   コンプレッサー → ドライブ (オーバードライブ / ディストーション / メタル / ファズ)
 *   → アンプEQ → キャビネット → コーラス → ディレイ → リバーブ → マスター音量 → スピーカー
 *
 * 画面: 再生バーの「🎛 音色」ボタンでペダルボードを開き、プリセットの選択、
 * 各エフェクトの ON/OFF とつまみ (ドラッグ / ホイール / 矢印キー / ダブルクリックで初期値) を調整できます。
 * 設定とユーザープリセットはこの端末 (localStorage) に保存されます。
 */
(function () {
  'use strict';

  var STORE_KEY = 'tabcraft_fx_v1';
  var USER_PRESETS_KEY = 'tabcraft_fx_user_presets_v1';

  var Native = window.AudioContext || window.webkitAudioContext;
  if (!Native) return;

  // ───────────────────────── settings ─────────────────────────
  // Every knob is 0–100; the mapping to real values lives in apply*().
  var DEFAULTS = {
    on: true,
    comp: { on: false, sustain: 40, level: 50 },
    drive: { on: false, type: 'od', gain: 50, tone: 55, level: 50 },
    amp: { on: true, bass: 50, mid: 50, treble: 50 },
    cab: { on: false },
    chorus: { on: false, rate: 30, depth: 45, mix: 45 },
    delay: { on: false, time: 35, feedback: 30, mix: 25 },
    reverb: { on: false, decay: 35, mix: 22 },
    master: { volume: 70 }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function merge(base, over) {
    var out = clone(base);
    if (!over || typeof over !== 'object') return out;
    Object.keys(out).forEach(function (k) {
      if (over[k] === undefined) return;
      if (out[k] && typeof out[k] === 'object') {
        Object.keys(out[k]).forEach(function (kk) {
          if (over[k] && over[k][kk] !== undefined && typeof over[k][kk] === typeof out[k][kk]) out[k][kk] = over[k][kk];
        });
      } else if (typeof over[k] === typeof out[k]) {
        out[k] = over[k];
      }
    });
    return out;
  }
  // A preset lists only what differs from DEFAULTS.
  function P(name, icon, diff) { return { name: name, icon: icon, settings: merge(DEFAULTS, diff) }; }

  var PRESETS = [
    P('クリーン', '✨', { comp: { on: true, sustain: 35 }, reverb: { on: true, decay: 30, mix: 18 } }),
    P('ジャズ', '🎷', { amp: { bass: 62, mid: 52, treble: 30 }, cab: { on: true }, reverb: { on: true, decay: 30, mix: 15 } }),
    P('クランチ', '🔸', { drive: { on: true, type: 'od', gain: 32, tone: 55, level: 55 }, amp: { bass: 52, mid: 58, treble: 55 }, cab: { on: true }, reverb: { on: true, decay: 25, mix: 14 } }),
    P('オーバードライブ', '🟠', { drive: { on: true, type: 'od', gain: 62, tone: 58, level: 52 }, amp: { bass: 55, mid: 60, treble: 55 }, cab: { on: true }, reverb: { on: true, decay: 28, mix: 15 } }),
    P('ディストーション', '🔥', { drive: { on: true, type: 'ds', gain: 65, tone: 55, level: 50 }, amp: { bass: 58, mid: 45, treble: 58 }, cab: { on: true }, reverb: { on: true, decay: 25, mix: 12 } }),
    P('メタル', '🤘', { comp: { on: true, sustain: 30 }, drive: { on: true, type: 'metal', gain: 80, tone: 60, level: 48 }, amp: { bass: 66, mid: 34, treble: 64 }, cab: { on: true }, reverb: { on: true, decay: 20, mix: 10 } }),
    P('ファズ', '🌀', { drive: { on: true, type: 'fuzz', gain: 72, tone: 45, level: 48 }, amp: { bass: 60, mid: 50, treble: 48 }, cab: { on: true } }),
    P('リード (ソロ)', '🎸', { comp: { on: true, sustain: 55 }, drive: { on: true, type: 'ds', gain: 72, tone: 62, level: 52 }, amp: { bass: 52, mid: 62, treble: 58 }, cab: { on: true }, delay: { on: true, time: 38, feedback: 32, mix: 24 }, reverb: { on: true, decay: 45, mix: 24 } }),
    P('アンビエント', '🌌', { comp: { on: true, sustain: 50 }, chorus: { on: true, rate: 22, depth: 55, mix: 50 }, delay: { on: true, time: 55, feedback: 48, mix: 34 }, reverb: { on: true, decay: 80, mix: 45 } }),
    P('80s コーラス', '💿', { comp: { on: true, sustain: 45 }, chorus: { on: true, rate: 35, depth: 60, mix: 55 }, amp: { treble: 60 }, reverb: { on: true, decay: 40, mix: 22 } })
  ];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  var saved = null;
  try { saved = JSON.parse(lsGet(STORE_KEY) || 'null'); } catch (e) { saved = null; }
  var state = merge(DEFAULTS, saved && saved.settings);
  var currentPreset = saved && typeof saved.preset === 'string' ? saved.preset : 'クリーン';
  if (!saved) state = clone(PRESETS[0].settings);

  var userPresets = [];
  try {
    var up = JSON.parse(lsGet(USER_PRESETS_KEY) || '[]');
    if (Array.isArray(up)) userPresets = up.filter(function (p) { return p && typeof p.name === 'string'; })
      .map(function (p) { return { name: p.name.slice(0, 24), icon: '⭐', settings: merge(DEFAULTS, p.settings), user: true }; });
  } catch (e) {}

  var saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      lsSet(STORE_KEY, JSON.stringify({ preset: currentPreset, settings: state }));
    }, 150);
  }
  function persistUser() {
    lsSet(USER_PRESETS_KEY, JSON.stringify(userPresets.map(function (p) { return { name: p.name, settings: p.settings }; })));
  }

  // ───────────────────────── DSP helpers ─────────────────────────
  var clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var expMap = function (a, b, t) { return a * Math.pow(b / a, clamp(t, 0, 1)); };
  var dbToGain = function (db) { return Math.pow(10, db / 20); };

  function setP(param, value, ctx) {
    if (!param) return;
    try {
      param.cancelScheduledValues(ctx.currentTime);
      param.setTargetAtTime(value, ctx.currentTime, 0.025);
    } catch (e) {
      try { param.value = value; } catch (e2) {}
    }
  }

  function makeCurve(type) {
    var n = 4096, c = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (i / (n - 1)) * 2 - 1, y;
      if (type === 'od') {
        // soft, slightly asymmetric tube-like clipping
        y = x >= 0 ? Math.tanh(3 * x) / Math.tanh(3) : Math.tanh(2.4 * x) / Math.tanh(2.4) * 0.92;
      } else if (type === 'ds') {
        y = Math.sign(x) * (1 - Math.exp(-5 * Math.abs(x))) / (1 - Math.exp(-5));
      } else if (type === 'metal') {
        y = Math.atan(9 * x) / Math.atan(9);
      } else { // fuzz: nearly square
        var z = clamp(1.6 * x, -1, 1);
        y = 1.5 * z - 0.5 * z * z * z;
      }
      c[i] = y;
    }
    return c;
  }
  var CURVES = {};
  function curve(type) { return CURVES[type] || (CURVES[type] = makeCurve(type)); }

  // Per drive type: gain range, input high-pass, mid hump, output trim.
  var DRIVE_TYPES = {
    od: { label: 'オーバードライブ', short: 'OD', gainMin: 1.5, gainMax: 40, hpf: 180, humpDb: 6, humpF: 750, scoopDb: 0, trim: 0.36 },
    ds: { label: 'ディストーション', short: 'DIST', gainMin: 4, gainMax: 120, hpf: 90, humpDb: 2, humpF: 900, scoopDb: 0, trim: 0.26 },
    metal: { label: 'メタル', short: 'METAL', gainMin: 10, gainMax: 260, hpf: 160, humpDb: 0, humpF: 900, scoopDb: -8, trim: 0.23 },
    fuzz: { label: 'ファズ', short: 'FUZZ', gainMin: 6, gainMax: 200, hpf: 45, humpDb: -3, humpF: 800, scoopDb: 0, trim: 0.24 }
  };

  // A section that can be switched on and off without clicks: in → dry → out, in → [effect] → wet → out.
  function makeStage(ctx, mixMode) {
    var s = { input: ctx.createGain(), output: ctx.createGain(), dry: ctx.createGain(), wet: ctx.createGain(), mixMode: !!mixMode };
    s.input.connect(s.dry); s.dry.connect(s.output);
    s.wet.connect(s.output);
    s.wet.gain.value = 0;
    s.set = function (on, mix) {
      if (s.mixMode) { setP(s.dry.gain, 1, ctx); setP(s.wet.gain, on ? mix : 0, ctx); }
      else { setP(s.dry.gain, on ? 0 : 1, ctx); setP(s.wet.gain, on ? 1 : 0, ctx); }
    };
    return s;
  }

  function biquad(ctx, type, f, q, g) {
    var b = ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f;
    if (q != null) b.Q.value = q;
    if (g != null) b.gain.value = g;
    return b;
  }

  function reverbIR(ctx, seconds) {
    var rate = ctx.sampleRate, len = Math.max(1, Math.floor(rate * seconds)), pre = Math.floor(rate * 0.012);
    var buf = ctx.createBuffer(2, len + pre, rate);
    for (var ch = 0; ch < 2; ch++) {
      var d = buf.getChannelData(ch), lp = 0;
      for (var i = 0; i < len; i++) {
        var t = i / len;
        var env = Math.pow(1 - t, 2.2) * Math.exp(-3 * t);
        var k = lerp(0.55, 0.08, t); // the tail gets darker
        lp += k * ((Math.random() * 2 - 1) - lp);
        d[i + pre] = lp * env;
      }
    }
    return buf;
  }

  // ───────────────────────── the chain ─────────────────────────
  var chains = [];

  function buildChain(ctx, realDest) {
    var c = { ctx: ctx };
    c.input = ctx.createGain();
    c.master = makeStage(ctx, false); // global bypass around everything but the volume
    c.input.connect(c.master.input);

    // compressor
    c.comp = makeStage(ctx, false);
    c.compNode = ctx.createDynamicsCompressor();
    c.compNode.knee.value = 12; c.compNode.attack.value = 0.006; c.compNode.release.value = 0.22;
    c.compMake = ctx.createGain();
    c.comp.input.connect(c.compNode); c.compNode.connect(c.compMake); c.compMake.connect(c.comp.wet);

    // drive
    c.drive = makeStage(ctx, false);
    c.dHpf = biquad(ctx, 'highpass', 120, 0.7);
    c.dHump = biquad(ctx, 'peaking', 750, 0.9, 0);
    c.dPre = ctx.createGain();
    c.dShaper = ctx.createWaveShaper();
    c.dShaper.oversample = '4x';
    c.dDc = biquad(ctx, 'highpass', 25, 0.7);
    c.dScoop = biquad(ctx, 'peaking', 520, 0.8, 0);
    c.dTone = biquad(ctx, 'lowpass', 5000, 0.6);
    c.dLevel = ctx.createGain();
    c.drive.input.connect(c.dHpf); c.dHpf.connect(c.dHump); c.dHump.connect(c.dPre); c.dPre.connect(c.dShaper);
    c.dShaper.connect(c.dDc); c.dDc.connect(c.dScoop); c.dScoop.connect(c.dTone); c.dTone.connect(c.dLevel); c.dLevel.connect(c.drive.wet);

    // amp EQ
    c.amp = makeStage(ctx, false);
    c.eqLow = biquad(ctx, 'lowshelf', 140, null, 0);
    c.eqMid = biquad(ctx, 'peaking', 750, 0.8, 0);
    c.eqHigh = biquad(ctx, 'highshelf', 3000, null, 0);
    c.amp.input.connect(c.eqLow); c.eqLow.connect(c.eqMid); c.eqMid.connect(c.eqHigh); c.eqHigh.connect(c.amp.wet);

    // cabinet (speaker) simulation
    c.cab = makeStage(ctx, false);
    var cabHp = biquad(ctx, 'highpass', 85, 0.8);
    var cabRes = biquad(ctx, 'peaking', 120, 1.2, 3);
    var cabPres = biquad(ctx, 'peaking', 2300, 1.1, 3);
    var cabLp1 = biquad(ctx, 'lowpass', 4800, 0.9);
    var cabLp2 = biquad(ctx, 'lowpass', 6500, 0.6);
    c.cab.input.connect(cabHp); cabHp.connect(cabRes); cabRes.connect(cabPres); cabPres.connect(cabLp1); cabLp1.connect(cabLp2); cabLp2.connect(c.cab.wet);

    // chorus: two modulated delay lines panned left / right
    c.chorus = makeStage(ctx, true);
    c.chVoices = [];
    [[-0.7, 1], [0.7, 1.17]].forEach(function (v) {
      var dl = ctx.createDelay(0.1); dl.delayTime.value = 0.014;
      var lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.8;
      var dep = ctx.createGain(); dep.gain.value = 0.003;
      lfo.connect(dep); dep.connect(dl.delayTime);
      try { lfo.start(); } catch (e) {}
      var out = dl;
      if (ctx.createStereoPanner) { var pan = ctx.createStereoPanner(); pan.pan.value = v[0]; dl.connect(pan); out = pan; }
      c.chorus.input.connect(dl); out.connect(c.chorus.wet);
      c.chVoices.push({ lfo: lfo, depth: dep, rateMul: v[1] });
    });

    // delay with darkening repeats
    c.delay = makeStage(ctx, true);
    c.dlNode = ctx.createDelay(2);
    c.dlFb = ctx.createGain();
    c.dlLp = biquad(ctx, 'lowpass', 3600, 0.5);
    c.delay.input.connect(c.dlNode); c.dlNode.connect(c.dlLp); c.dlLp.connect(c.dlFb); c.dlFb.connect(c.dlNode);
    c.dlLp.connect(c.delay.wet);

    // reverb
    c.reverb = makeStage(ctx, true);
    c.conv = ctx.createConvolver();
    c.convDecay = -1;
    c.reverb.input.connect(c.conv); c.conv.connect(c.reverb.wet);

    // series: comp → drive → amp → cab → chorus → delay → reverb
    var order = [c.comp, c.drive, c.amp, c.cab, c.chorus, c.delay, c.reverb];
    c.master.input.connect(order[0].input);
    for (var i = 0; i < order.length - 1; i++) order[i].output.connect(order[i + 1].input);
    order[order.length - 1].output.connect(c.master.wet);

    // volume, a safety limiter and a meter
    c.volume = ctx.createGain();
    c.limiter = ctx.createDynamicsCompressor();
    c.limiter.threshold.value = -2; c.limiter.knee.value = 0; c.limiter.ratio.value = 20;
    c.limiter.attack.value = 0.002; c.limiter.release.value = 0.1;
    c.analyser = ctx.createAnalyser();
    c.analyser.fftSize = 1024;
    c.master.output.connect(c.volume); c.volume.connect(c.limiter); c.limiter.connect(realDest);
    c.limiter.connect(c.analyser);
    return c;
  }

  function applyChain(c, s) {
    var ctx = c.ctx, on = !!s.on;
    c.master.set(on);

    var cs = s.comp.sustain / 100;
    c.comp.set(s.comp.on);
    setP(c.compNode.threshold, lerp(-10, -42, cs), ctx);
    setP(c.compNode.ratio, lerp(2.5, 10, cs), ctx);
    setP(c.compMake.gain, dbToGain(lerp(0, 9, cs)) * dbToGain((s.comp.level - 50) / 50 * 10), ctx);

    var dt = DRIVE_TYPES[s.drive.type] || DRIVE_TYPES.od;
    c.drive.set(s.drive.on);
    if (c.dShaper._type !== s.drive.type) { c.dShaper.curve = curve(s.drive.type in DRIVE_TYPES ? s.drive.type : 'od'); c.dShaper._type = s.drive.type; }
    setP(c.dHpf.frequency, dt.hpf, ctx);
    setP(c.dHump.frequency, dt.humpF, ctx);
    setP(c.dHump.gain, dt.humpDb, ctx);
    setP(c.dScoop.gain, dt.scoopDb, ctx);
    setP(c.dPre.gain, expMap(dt.gainMin, dt.gainMax, s.drive.gain / 100), ctx);
    setP(c.dTone.frequency, expMap(1100, 9500, s.drive.tone / 100), ctx);
    setP(c.dLevel.gain, dt.trim * Math.pow(s.drive.level / 50, 1.6), ctx);

    c.amp.set(s.amp.on);
    setP(c.eqLow.gain, (s.amp.bass - 50) / 50 * 12, ctx);
    setP(c.eqMid.gain, (s.amp.mid - 50) / 50 * 12, ctx);
    setP(c.eqHigh.gain, (s.amp.treble - 50) / 50 * 12, ctx);

    c.cab.set(s.cab.on);

    c.chorus.set(s.chorus.on, s.chorus.mix / 100 * 0.9);
    var rate = expMap(0.1, 6, s.chorus.rate / 100), depth = lerp(0.0004, 0.0065, s.chorus.depth / 100);
    c.chVoices.forEach(function (v) { setP(v.lfo.frequency, rate * v.rateMul, ctx); setP(v.depth.gain, depth, ctx); });

    c.delay.set(s.delay.on, s.delay.mix / 100 * 0.8);
    setP(c.dlNode.delayTime, lerp(0.06, 1.2, s.delay.time / 100), ctx);
    setP(c.dlFb.gain, s.delay.feedback / 100 * 0.85, ctx);

    c.reverb.set(s.reverb.on, s.reverb.mix / 100 * 0.9);
    var decay = Math.round(expMap(0.4, 7, s.reverb.decay / 100) * 20) / 20;
    if (s.reverb.on && decay !== c.convDecay) {
      clearTimeout(c.convTimer);
      var first = c.convDecay < 0;
      c.convTimer = setTimeout(function () {
        try { c.conv.buffer = reverbIR(ctx, decay); c.convDecay = decay; } catch (e) {}
      }, first ? 0 : 140);
    }

    var v = s.master.volume / 70;
    setP(c.volume.gain, v * v, ctx);
  }

  function applyAll() {
    chains = chains.filter(function (c) { return c.ctx.state !== 'closed'; });
    chains.forEach(function (c) { try { applyChain(c, state); } catch (e) {} });
  }

  // ───────────────────────── AudioContext hook ─────────────────────────
  var FXAudioContext;
  try {
    FXAudioContext = class extends Native {
      constructor(opts) {
        super(opts);
        try {
          var realDest = this.destination;
          var c = buildChain(this, realDest);
          applyChain(c, state);
          chains.push(c);
          Object.defineProperty(this, 'destination', { configurable: true, get: function () { return c.input; } });
          Object.defineProperty(this, 'tcRealDestination', { configurable: true, value: realDest });
        } catch (e) {
          if (window.console) console.warn('[TabCraft FX] effects unavailable:', e);
        }
      }
    };
    window.AudioContext = FXAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = FXAudioContext;
  } catch (e) {
    return;
  }

  function liveChain() {
    for (var i = chains.length - 1; i >= 0; i--) if (chains[i].ctx.state !== 'closed') return chains[i];
    return null;
  }

  // ───────────────────────── audition riff ─────────────────────────
  function pluck(ctx, dest, midi, t, dur, vel) {
    var f = 440 * Math.pow(2, (midi - 69) / 12);
    var a = ctx.createOscillator(), b = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    a.type = 'sawtooth'; b.type = 'triangle';
    a.frequency.value = f; b.frequency.value = f * 1.002;
    lp.type = 'lowpass'; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(Math.min(9000, f * 9), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.6), t + dur * 0.9);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16 * vel, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.06 * vel, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    a.connect(lp); b.connect(lp); lp.connect(g); g.connect(dest);
    a.start(t); b.start(t); a.stop(t + dur + 0.02); b.stop(t + dur + 0.02);
  }
  var auditionCtx = null;
  function audition() {
    var c = liveChain(), ctx = c && c.ctx;
    if (!ctx) { auditionCtx = auditionCtx || new FXAudioContext(); ctx = auditionCtx; }
    try { if (ctx.state !== 'running') ctx.resume(); } catch (e) {}
    var t = ctx.currentTime + 0.06, dest = ctx.destination, q = 0.2;
    // E5 power chord ×2, G5, A5 (let ring), then an open E major strum
    var riff = [[[40, 47, 52], 0, q], [[40, 47, 52], 1, q], [[43, 50, 55], 2, q * 1.5], [[45, 52, 57], 3.5, q * 2.5]];
    riff.forEach(function (r) { r[0].forEach(function (m) { pluck(ctx, dest, m, t + r[1] * q, r[2] + 0.05, 1); }); });
    var s = t + 6.5 * q;
    [40, 47, 52, 56, 59, 64].forEach(function (m, i) { pluck(ctx, dest, m, s + i * 0.022, 1.8, 0.8); });
  }

  // ───────────────────────── UI ─────────────────────────
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  var CSS = [
    '#tfx-btn.tfx-on{color:var(--tc-accent-text,#f6b357);border-color:var(--tc-accent-line,rgba(240,164,58,.45));background:var(--tc-accent-soft,rgba(240,164,58,.13))}',
    '#tfx-panel{position:fixed;z-index:1200;left:50%;transform:translateX(-50%);top:calc(var(--tc-header-h,96px) + 8px);width:min(1080px,calc(100vw - 16px));max-height:calc(100vh - var(--tc-header-h,96px) - 24px);overflow:auto;',
    'background:var(--tc-surface,#16171c);color:var(--tc-text,#ececf1);border:1px solid var(--tc-line-strong,rgba(255,255,255,.14));border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.5);',
    'font-family:var(--tc-font,system-ui,sans-serif);font-size:12.5px;padding:14px 16px 16px;box-sizing:border-box}',
    '#tfx-panel[hidden]{display:none}',
    '#tfx-panel *{box-sizing:border-box}',
    '.tfx-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}',
    '.tfx-head h3{margin:0;font-size:15px;font-weight:800;letter-spacing:.02em}',
    '.tfx-head .tfx-sp{flex:1}',
    '.tfx-btn{appearance:none;border:1px solid var(--tc-line-strong,rgba(255,255,255,.14));background:var(--tc-surface-2,#1d1f25);color:inherit;border-radius:8px;height:30px;padding:0 11px;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}',
    '.tfx-btn:hover{background:var(--tc-surface-3,#262830)}',
    '.tfx-btn:focus-visible,.tfx-knob:focus-visible,.tfx-fs:focus-visible,.tfx-chip:focus-visible,.tfx-seg button:focus-visible{outline:2px solid var(--tc-accent,#f0a43a);outline-offset:2px}',
    '.tfx-btn.tfx-primary{background:var(--tc-accent,#f0a43a);color:var(--tc-accent-ink,#1c1306);border-color:transparent}',
    '.tfx-btn.tfx-primary:hover{background:var(--tc-accent-strong,#ffb957)}',
    '.tfx-x{width:30px;padding:0;font-size:15px}',
    '.tfx-power{display:inline-flex;align-items:center;gap:7px}',
    '.tfx-power .tfx-led{width:9px;height:9px;border-radius:50%;background:#444;box-shadow:inset 0 0 0 1px rgba(0,0,0,.4)}',
    '.tfx-power[aria-pressed="true"] .tfx-led{background:#34d399;box-shadow:0 0 8px #34d399}',
    '.tfx-meter{width:90px;height:8px;border-radius:4px;background:var(--tc-sunken,#0b0c0f);overflow:hidden;border:1px solid var(--tc-line,rgba(255,255,255,.075))}',
    '.tfx-meter i{display:block;height:100%;width:0;background:linear-gradient(90deg,#34d399 0%,#34d399 65%,#facc15 82%,#f87171 100%);background-size:90px 100%;transition:width .06s linear}',
    '.tfx-presets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;align-items:center}',
    '.tfx-presets .tfx-lbl{font-size:11.5px;font-weight:800;color:var(--tc-text-2,#a3a3b0);margin-right:4px;letter-spacing:.04em}',
    '.tfx-chip{appearance:none;border:1px solid var(--tc-line-strong,rgba(255,255,255,.14));background:transparent;color:inherit;border-radius:999px;height:28px;padding:0 11px;font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:5px}',
    '.tfx-chip:hover{background:var(--tc-surface-2,#1d1f25)}',
    '.tfx-chip[aria-pressed="true"]{background:var(--tc-accent-soft,rgba(240,164,58,.13));border-color:var(--tc-accent-line,rgba(240,164,58,.45));color:var(--tc-accent-text,#f6b357);font-weight:700}',
    '.tfx-chip .tfx-del{margin-left:2px;opacity:.6;font-size:11px}',
    '.tfx-chip .tfx-del:hover{opacity:1}',
    '.tfx-board{display:flex;flex-wrap:wrap;gap:10px;padding:4px 2px 8px;align-items:stretch}',
    '.tfx-board.tfx-bypassed .tfx-pedal{opacity:.45}',
    '.tfx-pedal{--c:#888;flex:1 0 auto;min-width:132px;display:flex;flex-direction:column;align-items:center;gap:10px;padding:10px 10px 12px;border-radius:14px;',
    'background:linear-gradient(180deg,color-mix(in srgb,var(--c) 30%,#1b1c22) 0%,color-mix(in srgb,var(--c) 14%,#141519) 100%);border:1px solid color-mix(in srgb,var(--c) 45%,transparent);color:#f2f2f5;transition:opacity .15s}',
    '.tfx-pedal.tfx-off{filter:saturate(.35) brightness(.8)}',
    '.tfx-ptitle{display:flex;align-items:center;gap:7px;width:100%;font-weight:800;font-size:12px;letter-spacing:.03em}',
    '.tfx-ptitle span{flex:1}',
    '.tfx-led{width:9px;height:9px;border-radius:50%;background:#3a1010;box-shadow:inset 0 0 0 1px rgba(0,0,0,.5);flex:none}',
    '.tfx-pedal:not(.tfx-off) .tfx-ptitle .tfx-led{background:#ff4d4d;box-shadow:0 0 8px #ff4d4d}',
    '.tfx-knobs{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}',
    '.tfx-kwrap{display:flex;flex-direction:column;align-items:center;gap:3px;width:56px}',
    '.tfx-knob{width:44px;height:44px;border-radius:50%;position:relative;cursor:ns-resize;touch-action:none;',
    'background:radial-gradient(circle at 35% 30%,#4a4c55,#1c1d22 70%);box-shadow:0 2px 5px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.12)}',
    '.tfx-knob::before{content:"";position:absolute;inset:-5px;border-radius:50%;background:conic-gradient(from 225deg,var(--c) calc(var(--p) * 270deg),rgba(255,255,255,.1) 0 270deg,transparent 0)}',
    '.tfx-knob::after{content:"";position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle at 35% 30%,#4a4c55,#1c1d22 70%)}',
    '.tfx-knob i{position:absolute;z-index:1;left:50%;top:4px;width:3px;height:14px;margin-left:-1.5px;border-radius:2px;background:#fff;transform-origin:50% 18px;transform:rotate(calc(var(--p) * 270deg - 135deg))}',
    '.tfx-klabel{font-size:10.5px;font-weight:700;opacity:.85;white-space:nowrap}',
    '.tfx-kval{font-size:10px;font-family:var(--tc-mono,monospace);opacity:.65}',
    '.tfx-seg{display:flex;flex-wrap:wrap;gap:3px;justify-content:center;max-width:190px}',
    '.tfx-seg button{appearance:none;border:1px solid rgba(255,255,255,.22);background:rgba(0,0,0,.25);color:#eee;border-radius:6px;height:22px;padding:0 6px;font:inherit;font-size:10.5px;font-weight:700;cursor:pointer}',
    '.tfx-seg button[aria-pressed="true"]{background:var(--c);color:#111;border-color:transparent}',
    '.tfx-fs{appearance:none;margin-top:auto;width:46px;height:30px;border-radius:8px;border:1px solid rgba(0,0,0,.6);cursor:pointer;',
    'background:linear-gradient(180deg,#d7d8dd,#8d8f96);box-shadow:0 3px 0 #3c3d42,inset 0 1px 0 #fff;color:#222;font-size:10px;font-weight:800}',
    '.tfx-fs:active{transform:translateY(2px);box-shadow:0 1px 0 #3c3d42}',
    '.tfx-foot{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;color:var(--tc-text-3,#6e6e7c);font-size:11.5px}',
    '.tfx-foot .tfx-sp{flex:1}',
    '@media (max-width:640px){#tfx-panel{top:8px;max-height:calc(100vh - 16px)}.tfx-pedal{min-width:120px}}'
  ].join('\n');

  var PEDALS = [
    { key: 'comp', name: 'コンプ', en: 'COMP', color: '#3b82f6', knobs: [['sustain', 'サステイン'], ['level', 'レベル']], tip: '音量をそろえて伸びを良くします' },
    { key: 'drive', name: 'ドライブ', en: 'DRIVE', color: '#f97316', knobs: [['gain', 'ゲイン'], ['tone', 'トーン'], ['level', 'レベル']], types: true, tip: '音を歪ませます' },
    { key: 'amp', name: 'アンプEQ', en: 'AMP', color: '#a3a3a3', knobs: [['bass', 'ベース'], ['mid', 'ミドル'], ['treble', 'トレブル']], tip: '低音・中音・高音のバランス' },
    { key: 'cab', name: 'キャビネット', en: 'CAB', color: '#8b5cf6', knobs: [], tip: 'スピーカーを通したような丸い音にします (歪みと一緒に使うと自然)' },
    { key: 'chorus', name: 'コーラス', en: 'CHORUS', color: '#06b6d4', knobs: [['rate', 'スピード'], ['depth', '深さ'], ['mix', 'ミックス']], tip: '音に揺れと広がりを加えます' },
    { key: 'delay', name: 'ディレイ', en: 'DELAY', color: '#22c55e', knobs: [['time', 'タイム'], ['feedback', 'リピート'], ['mix', 'ミックス']], tip: 'やまびこのように音を繰り返します' },
    { key: 'reverb', name: 'リバーブ', en: 'REVERB', color: '#ec4899', knobs: [['decay', '残響'], ['mix', 'ミックス']], tip: '部屋やホールの響きを加えます' },
    { key: 'master', name: 'マスター', en: 'MASTER', color: '#eab308', knobs: [['volume', '音量']], noSwitch: true, tip: '全体の音量' }
  ];

  function knobText(pk, kk, v) {
    if (pk === 'amp') { var db = Math.round((v - 50) / 50 * 12); return (db > 0 ? '+' : '') + db + 'dB'; }
    if (pk === 'delay' && kk === 'time') return Math.round(lerp(60, 1200, v / 100)) + 'ms';
    if (pk === 'reverb' && kk === 'decay') return expMap(0.4, 7, v / 100).toFixed(1) + 's';
    if (pk === 'chorus' && kk === 'rate') return expMap(0.1, 6, v / 100).toFixed(1) + 'Hz';
    return String(Math.round(v));
  }

  var ui = {};
  var knobs = [];

  function presetSettingsEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  function setState(next, presetName) {
    state = merge(DEFAULTS, next);
    currentPreset = presetName || '';
    applyAll(); persist(); refresh();
  }
  function changed() {
    // Touching a knob turns the preset into "カスタム" unless it still matches.
    var all = PRESETS.concat(userPresets), match = '';
    for (var i = 0; i < all.length; i++) if (presetSettingsEqual(all[i].settings, state)) { match = all[i].name; break; }
    currentPreset = match;
    applyAll(); persist(); refresh();
  }

  function makeKnob(pk, kk, label, color) {
    var wrap = el('div', 'tfx-kwrap');
    var k = el('div', 'tfx-knob');
    k.tabIndex = 0;
    k.setAttribute('role', 'slider');
    k.setAttribute('aria-label', label);
    k.setAttribute('aria-valuemin', '0');
    k.setAttribute('aria-valuemax', '100');
    k.style.setProperty('--c', color);
    k.appendChild(el('i'));
    var lab = el('div', 'tfx-klabel', label), val = el('div', 'tfx-kval');
    wrap.appendChild(k); wrap.appendChild(lab); wrap.appendChild(val);
    var obj = {
      pk: pk, kk: kk, el: k,
      get: function () { return state[pk][kk]; },
      set: function (v) { v = Math.round(clamp(v, 0, 100)); if (v === state[pk][kk]) return; state[pk][kk] = v; changed(); },
      render: function () {
        var v = state[pk][kk];
        k.style.setProperty('--p', String(v / 100));
        k.setAttribute('aria-valuenow', String(v));
        k.setAttribute('aria-valuetext', knobText(pk, kk, v));
        val.textContent = knobText(pk, kk, v);
      }
    };
    var startY = 0, startV = 0, dragging = false;
    k.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      dragging = true; startY = e.clientY; startV = obj.get();
      try { k.setPointerCapture(e.pointerId); } catch (er) {}
      k.focus(); e.preventDefault();
    });
    k.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var range = e.shiftKey ? 600 : 160;
      obj.set(startV + (startY - e.clientY) / range * 100);
    });
    var end = function () { dragging = false; };
    k.addEventListener('pointerup', end);
    k.addEventListener('pointercancel', end);
    k.addEventListener('wheel', function (e) { e.preventDefault(); obj.set(obj.get() + (e.deltaY < 0 ? 2 : -2)); }, { passive: false });
    k.addEventListener('dblclick', function () { obj.set(DEFAULTS[pk][kk]); });
    knobs.push(obj);
    return wrap;
  }

  function knobKey(obj, e) {
    var step = e.shiftKey ? 10 : 1, v = obj.get();
    switch (e.key) {
      case 'ArrowUp': case 'ArrowRight': v += step; break;
      case 'ArrowDown': case 'ArrowLeft': v -= step; break;
      case 'PageUp': v += 10; break;
      case 'PageDown': v -= 10; break;
      case 'Home': v = 0; break;
      case 'End': v = 100; break;
      default: return false;
    }
    obj.set(v);
    return true;
  }

  function buildPanel() {
    var style = el('style'); style.id = 'tfx-style'; style.textContent = CSS;
    document.head.appendChild(style);

    var panel = el('div'); panel.id = 'tfx-panel'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'エフェクト (音色)');

    var head = el('div', 'tfx-head');
    head.appendChild(el('h3', null, '🎛 エフェクト'));
    var power = el('button', 'tfx-btn tfx-power'); power.type = 'button';
    power.appendChild(el('span', 'tfx-led')); power.appendChild(el('span', null, 'エフェクト ON'));
    power.title = 'すべてのエフェクトをまとめて ON / OFF (原音と聴き比べ)';
    power.addEventListener('click', function () { state.on = !state.on; applyAll(); persist(); refresh(); });
    head.appendChild(power);
    var meter = el('div', 'tfx-meter'); meter.title = '出力レベル'; var mBar = el('i'); meter.appendChild(mBar);
    head.appendChild(meter);
    head.appendChild(el('span', 'tfx-sp'));
    var test = el('button', 'tfx-btn tfx-primary', '🎸 試聴'); test.type = 'button';
    test.title = '短いフレーズを今の音色で鳴らします';
    test.addEventListener('click', audition);
    head.appendChild(test);
    var save = el('button', 'tfx-btn', '⭐ プリセット保存'); save.type = 'button';
    save.title = '今の設定に名前を付けて保存';
    save.addEventListener('click', saveUserPreset);
    head.appendChild(save);
    var reset = el('button', 'tfx-btn', '↺ 初期化'); reset.type = 'button';
    reset.title = 'クリーンに戻す';
    reset.addEventListener('click', function () { setState(PRESETS[0].settings, PRESETS[0].name); });
    head.appendChild(reset);
    var close = el('button', 'tfx-btn tfx-x', '✕'); close.type = 'button'; close.title = '閉じる (Esc)';
    close.setAttribute('aria-label', '閉じる');
    close.addEventListener('click', function () { openPanel(false); });
    head.appendChild(close);
    panel.appendChild(head);

    var presets = el('div', 'tfx-presets');
    panel.appendChild(presets);

    var board = el('div', 'tfx-board');
    PEDALS.forEach(function (pd) {
      var p = el('div', 'tfx-pedal'); p.style.setProperty('--c', pd.color); p.title = pd.tip;
      var t = el('div', 'tfx-ptitle');
      if (!pd.noSwitch) t.appendChild(el('i', 'tfx-led'));
      t.appendChild(el('span', null, pd.name));
      t.appendChild(el('small', null, pd.en)).style.opacity = '.55';
      p.appendChild(t);
      if (pd.types) {
        var seg = el('div', 'tfx-seg');
        Object.keys(DRIVE_TYPES).forEach(function (ty) {
          var b = el('button', null, DRIVE_TYPES[ty].short); b.type = 'button'; b.title = DRIVE_TYPES[ty].label;
          b.dataset.type = ty;
          b.addEventListener('click', function () { state.drive.type = ty; if (!state.drive.on) state.drive.on = true; changed(); });
          seg.appendChild(b);
        });
        p.appendChild(seg);
        ui.driveSeg = seg;
      }
      if (pd.knobs.length) {
        var ks = el('div', 'tfx-knobs');
        pd.knobs.forEach(function (kd) { ks.appendChild(makeKnob(pd.key, kd[0], kd[1], pd.color)); });
        p.appendChild(ks);
      } else {
        var note = el('div', null, pd.tip); note.style.cssText = 'font-size:10.5px;opacity:.7;text-align:center;max-width:130px;line-height:1.5';
        p.appendChild(note);
      }
      if (!pd.noSwitch) {
        var fs = el('button', 'tfx-fs', 'ON/OFF'); fs.type = 'button';
        fs.setAttribute('aria-label', pd.name + ' の ON / OFF');
        fs.addEventListener('click', function () { state[pd.key].on = !state[pd.key].on; changed(); });
        p.appendChild(fs);
        pd.fs = fs;
      }
      pd.el = p;
      board.appendChild(p);
    });
    panel.appendChild(board);

    var foot = el('div', 'tfx-foot');
    foot.appendChild(el('span', null, 'つまみ: 上下ドラッグ (Shift で細かく)・ホイール・矢印キー／ダブルクリックで初期値'));
    foot.appendChild(el('span', 'tfx-sp'));
    foot.appendChild(el('span', null, '再生・ループ・集中練習の音すべてにかかります'));
    panel.appendChild(foot);

    document.body.appendChild(panel);
    ui.panel = panel; ui.power = power; ui.presets = presets; ui.board = board; ui.meter = mBar;
  }

  function renderPresets() {
    var box = ui.presets;
    box.textContent = '';
    box.appendChild(el('span', 'tfx-lbl', 'プリセット'));
    PRESETS.concat(userPresets).forEach(function (p) {
      var b = el('button', 'tfx-chip'); b.type = 'button';
      b.appendChild(el('span', null, p.icon));
      b.appendChild(el('span', null, p.name));
      b.setAttribute('aria-pressed', String(p.name === currentPreset));
      b.addEventListener('click', function (e) {
        if (e.target.classList.contains('tfx-del')) return;
        setState(p.settings, p.name);
      });
      if (p.user) {
        var d = el('span', 'tfx-del', '✕'); d.title = '「' + p.name + '」を削除'; d.setAttribute('role', 'button');
        d.addEventListener('click', function () {
          if (!window.confirm('ユーザープリセット「' + p.name + '」を削除しますか？')) return;
          userPresets = userPresets.filter(function (x) { return x !== p; });
          persistUser();
          if (currentPreset === p.name) currentPreset = '';
          refresh();
        });
        b.appendChild(d);
      }
      box.appendChild(b);
    });
    if (!currentPreset) {
      var c = el('span', 'tfx-chip', '🛠 カスタム'); c.setAttribute('aria-pressed', 'true'); c.style.cursor = 'default';
      box.appendChild(c);
    }
  }

  function saveUserPreset() {
    var name = window.prompt('プリセット名 (24文字まで)', currentPreset && !PRESETS.some(function (p) { return p.name === currentPreset; }) ? currentPreset : 'マイ音色');
    if (name == null) return;
    name = String(name).trim().slice(0, 24);
    if (!name) return;
    if (PRESETS.some(function (p) { return p.name === name; })) { toast('⚠ 組み込みプリセットと同じ名前は使えません'); return; }
    var existing = userPresets.filter(function (p) { return p.name === name; })[0];
    if (existing) existing.settings = clone(state);
    else userPresets.push({ name: name, icon: '⭐', settings: clone(state), user: true });
    persistUser();
    currentPreset = name; persist(); refresh();
    toast('⭐ プリセット「' + name + '」を保存しました');
  }

  function refresh() {
    if (ui.btn) {
      var label = state.on ? (currentPreset || 'カスタム') : 'OFF';
      ui.btnLabel.textContent = label;
      ui.btn.classList.toggle('tfx-on', state.on && currentPreset !== 'クリーン');
    }
    if (!ui.panel) return;
    ui.power.setAttribute('aria-pressed', String(!!state.on));
    ui.power.lastChild.textContent = state.on ? 'エフェクト ON' : 'エフェクト OFF (原音)';
    ui.board.classList.toggle('tfx-bypassed', !state.on);
    PEDALS.forEach(function (pd) {
      if (pd.noSwitch) return;
      pd.el.classList.toggle('tfx-off', !state[pd.key].on);
      pd.fs.setAttribute('aria-pressed', String(!!state[pd.key].on));
    });
    if (ui.driveSeg) [].forEach.call(ui.driveSeg.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.type === state.drive.type)); });
    knobs.forEach(function (k) { k.render(); });
    renderPresets();
  }

  var meterRaf = 0, meterBuf = null;
  function meterLoop() {
    meterRaf = 0;
    if (!ui.panel || ui.panel.hidden) return;
    var c = liveChain(), level = 0;
    if (c && c.ctx.state === 'running') {
      if (!meterBuf || meterBuf.length !== c.analyser.fftSize) meterBuf = new Float32Array(c.analyser.fftSize);
      c.analyser.getFloatTimeDomainData(meterBuf);
      var peak = 0;
      for (var i = 0; i < meterBuf.length; i++) { var a = Math.abs(meterBuf[i]); if (a > peak) peak = a; }
      level = peak > 0.0001 ? clamp((20 * Math.log10(peak) + 48) / 48, 0, 1) : 0;
    }
    ui.meter.style.width = (level * 100).toFixed(1) + '%';
    meterRaf = requestAnimationFrame(meterLoop);
  }

  function openPanel(open) {
    if (!ui.panel) return;
    ui.panel.hidden = !open;
    if (ui.btn) ui.btn.setAttribute('aria-expanded', String(open));
    if (open) {
      refresh();
      if (!meterRaf) meterRaf = requestAnimationFrame(meterLoop);
      var first = ui.panel.querySelector('.tfx-chip[aria-pressed="true"]') || ui.power;
      try { first.focus({ preventScroll: true }); } catch (e) {}
    } else if (ui.btn && ui.panel.contains(document.activeElement)) {
      ui.btn.focus();
    }
  }

  function buildButton() {
    var dock = document.querySelector('.transport-dock');
    var anchor = document.getElementById('btn-metro');
    var b = el('button', 'btn'); b.type = 'button'; b.id = 'tfx-btn';
    b.title = 'エフェクト・音色の調整 (ディストーション / オーバードライブ / コーラス / ディレイ / リバーブ など)';
    b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false');
    b.appendChild(document.createTextNode('🎛 音色: '));
    var lab = el('span'); b.appendChild(lab);
    b.addEventListener('click', function () { openPanel(ui.panel.hidden); });
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(b, anchor.nextSibling);
    else if (dock) dock.appendChild(b);
    else { b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:1100'; document.body.appendChild(b); }
    ui.btn = b; ui.btnLabel = lab;
  }

  function initUI() {
    if (document.getElementById('tfx-panel')) return;
    buildPanel();
    buildButton();
    refresh();

    // Keys inside the panel belong to the panel: stop the app's shortcuts (arrows move the cursor,
    // digits enter frets...) from also acting. Registered on window in the capture phase before
    // the app's own listeners, so it runs first. Default actions (Enter/Space on buttons) still happen.
    window.addEventListener('keydown', function (e) {
      if (!ui.panel || ui.panel.hidden) return;
      var inPanel = ui.panel.contains(e.target);
      if (e.key === 'Escape' && (inPanel || e.target === document.body || e.target === ui.btn)) {
        e.preventDefault(); e.stopImmediatePropagation(); openPanel(false); return;
      }
      if (!inPanel) return;
      var knob = knobs.filter(function (k) { return k.el === e.target; })[0];
      if (knob && knobKey(knob, e)) e.preventDefault();
      if (e.key !== 'Tab') e.stopImmediatePropagation();
    }, true);

    document.addEventListener('pointerdown', function (e) {
      if (!ui.panel || ui.panel.hidden) return;
      if (ui.panel.contains(e.target) || (ui.btn && ui.btn.contains(e.target))) return;
      openPanel(false);
    }, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
  else initUI();

  // For debugging and tests.
  window.TabCraftFX = {
    get settings() { return clone(state); },
    get preset() { return currentPreset; },
    presets: function () { return PRESETS.concat(userPresets).map(function (p) { return p.name; }); },
    setPreset: function (name) {
      var p = PRESETS.concat(userPresets).filter(function (x) { return x.name === name; })[0];
      if (p) setState(p.settings, p.name);
      return !!p;
    },
    set: function (partial) { setState(merge(state, partial), ''); changed(); },
    open: function () { openPanel(true); },
    close: function () { openPanel(false); },
    audition: audition,
    chains: function () { return chains.length; },
    // RMS level of the output right now, in dBFS (for tests)
    level: function () {
      var c = liveChain(); if (!c) return -Infinity;
      var buf = new Float32Array(c.analyser.fftSize); c.analyser.getFloatTimeDomainData(buf);
      var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return 10 * Math.log10(sum / buf.length + 1e-12);
    }
  };
})();
