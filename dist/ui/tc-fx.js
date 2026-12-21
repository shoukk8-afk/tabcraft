/*!
 * TabCraft — マルチエフェクター (音色の調整)
 *
 * 再生音にギター用エフェクトをかけるアドオン。既存アプリ (dist/app.bundle.min.js) には手を加えません。
 *
 * しくみ: このファイルはアプリ本体より先に読み込まれ、window.AudioContext を差し替えます。
 * 差し替えた AudioContext は `destination` (スピーカー) の代わりにエフェクトチェーンの入口を返すので、
 * アプリの再生音 (通常再生・ループ・集中練習) はすべて次の順でエフェクトを通ってから鳴ります。
 *
 *   コンプレッサー → ドライブ (Clean / Classic Dist / Blues Drive / Metal / Fuzz)
 *   → アンプEQ → キャビネット → グラフィックEQ (9バンド) → コーラス → ディレイ → リバーブ
 *   → マスター音量 → スピーカー
 *
 * 画面: 再生バーの「🎛 音色」ボタンでペダルボードを開き、プリセットの選択、
 * 各エフェクトの ON/OFF とつまみ (ドラッグ / ホイール / 矢印キー / ダブルクリックで初期値) を調整できます。
 * 設定とユーザープリセットはこの端末 (localStorage) に保存されます。
 *
 * 音源 (アプリの1音 = 三角波+ノコギリ波の発振器 をどう鳴らすか):
 *  - エレキ (クリーン) / エレキ (ミュート) (既定はクリーン): General MIDI のエレキギターを録音した
 *    サンプル音源 (MusyngKite soundfont) を soundfont-player で CDN から読み込んで鳴らします。
 *    初回の読み込み後は Cache Storage に保存され、次回からはすぐ・オフラインでも使えます。
 *  - 弦モデル: 弦をはじいた振動を計算する物理モデル (Karplus–Strong, AudioWorklet)。
 *    サンプルの読み込み中や読み込めないときもこれで鳴ります。
 *  - シンセ: アプリ従来の音。
 * どの音源も楽譜の音程・チョーキング・スライド・ビブラート・音量の変化 (アプリ側の指定) に従い、
 * 出力はエフェクトチェーンに入ります。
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
    drive: { on: false, type: 'blues', gain: 40, tone: 50, level: 55 },
    amp: { on: true, bass: 50, mid: 50, treble: 50 },
    cab: { on: false },
    // graphic EQ: band gains and output level in dB (−12…+12, 0.5 dB steps)
    eq: { on: false, level: 0, b0: 0, b1: 0, b2: 0, b3: 0, b4: 0, b5: 0, b6: 0, b7: 0, b8: 0 },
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
    P('クランチ', '🔸', { drive: { on: true, type: 'blues', gain: 32, tone: 55, level: 55 }, amp: { bass: 52, mid: 58, treble: 55 }, cab: { on: true }, reverb: { on: true, decay: 25, mix: 14 } }),
    P('オーバードライブ', '🟠', { drive: { on: true, type: 'blues', gain: 62, tone: 58, level: 52 }, amp: { bass: 55, mid: 60, treble: 55 }, cab: { on: true }, reverb: { on: true, decay: 28, mix: 15 } }),
    P('ディストーション', '🔥', { drive: { on: true, type: 'classic', gain: 65, tone: 55, level: 50 }, amp: { bass: 58, mid: 45, treble: 58 }, cab: { on: true }, reverb: { on: true, decay: 25, mix: 12 } }),
    P('メタル', '🤘', { comp: { on: true, sustain: 30 }, drive: { on: true, type: 'metal', gain: 80, tone: 60, level: 48 }, amp: { bass: 66, mid: 34, treble: 64 }, cab: { on: true }, reverb: { on: true, decay: 20, mix: 10 } }),
    P('ファズ', '🌀', { drive: { on: true, type: 'fuzz', gain: 72, tone: 45, level: 48 }, amp: { bass: 60, mid: 50, treble: 48 }, cab: { on: true } }),
    P('リード (ソロ)', '🎸', { comp: { on: true, sustain: 55 }, drive: { on: true, type: 'classic', gain: 72, tone: 62, level: 52 }, amp: { bass: 52, mid: 62, treble: 58 }, cab: { on: true }, delay: { on: true, time: 38, feedback: 32, mix: 24 }, reverb: { on: true, decay: 45, mix: 24 } }),
    P('アンビエント', '🌌', { comp: { on: true, sustain: 50 }, chorus: { on: true, rate: 22, depth: 55, mix: 50 }, delay: { on: true, time: 55, feedback: 48, mix: 34 }, reverb: { on: true, decay: 80, mix: 45 } }),
    P('80s コーラス', '💿', { comp: { on: true, sustain: 45 }, chorus: { on: true, rate: 35, depth: 60, mix: 55 }, amp: { treble: 60 }, reverb: { on: true, decay: 40, mix: 22 } })
  ];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  var saved = null;
  try { saved = JSON.parse(lsGet(STORE_KEY) || 'null'); } catch (e) { saved = null; }
  // drive modes were renamed: od → Blues Drive, ds → Classic Dist
  function migrate(st) {
    var t = st.drive.type, map = { od: 'blues', ds: 'classic' };
    if (map[t]) st.drive.type = map[t];
    if (['clean', 'classic', 'blues', 'metal', 'fuzz'].indexOf(st.drive.type) < 0) st.drive.type = 'blues';
    return st;
  }
  var state = migrate(merge(DEFAULTS, saved && saved.settings));
  var currentPreset = saved && typeof saved.preset === 'string' ? saved.preset : 'クリーン';
  if (!saved) state = clone(PRESETS[0].settings);

  var userPresets = [];
  try {
    var up = JSON.parse(lsGet(USER_PRESETS_KEY) || '[]');
    if (Array.isArray(up)) userPresets = up.filter(function (p) { return p && typeof p.name === 'string'; })
      .map(function (p) { return { name: p.name.slice(0, 24), icon: '⭐', settings: migrate(merge(DEFAULTS, p.settings)), user: true }; });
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
      if (type === 'stage1') {
        // gentle preamp stage: clean for small signals, rounds off peaks
        y = Math.tanh(1.6 * x) / Math.tanh(1.6);
      } else if (type === 'blues') {
        // soft clipping: smooth tanh, a little asymmetric (adds even harmonics like a tube)
        y = x >= 0 ? Math.tanh(2.2 * x) / Math.tanh(2.2) : Math.tanh(1.9 * x) / Math.tanh(2.2);
      } else if (type === 'classic') {
        // hard clipping: linear up to the rail, then a sharp (barely rounded) corner
        var h = 2 * x;
        y = h / Math.pow(1 + Math.pow(Math.abs(h), 8), 1 / 8);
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

  // Drive modes. For the clipping modes: gain range of the Drive knob, input high-pass, mid hump
  // before clipping, mid scoop after it, the low-pass that Tone moves (its value at Tone 50), output
  // trim. `defaults` are the knob positions set when the mode is chosen.
  var DRIVE_TYPES = {
    clean: { label: 'Clean — 歪ませず、ごく軽いコンプだけ (Drive = コンプの深さ、Tone = 高音/低音のバランス)', short: 'Clean', clean: true, trim: 1.2,
      defaults: { gain: 30, tone: 50, level: 50 } },
    classic: { label: 'Classic Dist — ハードクリップ寄りの硬い歪み。150Hz 以下を少し削ってから歪ませ、700Hz 付近を少し削って 4.2kHz で高域をカット', short: 'Classic Dist',
      gainMin: 3, gainMax: 150, hpf: 150, hpfQ: 0.5, split: 0.4, tight: 120, humpDb: 0, humpF: 900, scoopF: 700, scoopQ: 0.9, scoopDb: -5, lp: 4200, trim: 0.26,
      defaults: { gain: 60, tone: 50, level: 50 } },
    blues: { label: 'Blues Drive — tanh 系のなめらかな歪み。中音域は削らず自然に残し、4.5kHz で高域をカット', short: 'Blues Drive',
      gainMin: 1.2, gainMax: 24, hpf: 60, hpfQ: 0.6, split: 0, tight: 60, humpDb: 1.5, humpF: 800, scoopF: 700, scoopQ: 0.9, scoopDb: 0, lp: 4500, trim: 0.27,
      defaults: { gain: 40, tone: 50, level: 55 } },
    metal: { label: 'Metal — 深く硬い歪み、ミッドを大きく削る', short: 'Metal',
      gainMin: 10, gainMax: 260, hpf: 160, hpfQ: 0.7, split: 0.5, tight: 170, humpDb: 0, humpF: 900, scoopF: 520, scoopQ: 0.8, scoopDb: -8, lp: 5200, trim: 0.32,
      defaults: { gain: 80, tone: 55, level: 48 } },
    fuzz: { label: 'Fuzz — 矩形波に近い太い歪み', short: 'Fuzz',
      gainMin: 6, gainMax: 200, hpf: 45, hpfQ: 0.7, split: 0.6, tight: 50, humpDb: -3, humpF: 800, scoopF: 520, scoopQ: 0.8, scoopDb: 0, lp: 3800, trim: 0.26,
      defaults: { gain: 72, tone: 45, level: 48 } }
  };
  // Tone on the clipping modes: the low-pass cutoff, from about ÷2.3 to ×2.3 of the mode's value.
  function toneCutoff(dt, tone) { return dt.lp * Math.pow(2, (tone - 50) / 50 * 1.2); }
  // Tone on Clean: tilt EQ around 800 Hz, ±6 dB.
  function toneTilt(tone) { return (tone - 50) / 50 * 6; }

  // Graphic EQ bands (octaves), peaking filters.
  var EQ_FREQS = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  var EQ_Q = 1.4;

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
  var nativeOsc = Native.prototype.createOscillator;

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
    c.dHpf = biquad(ctx, 'highpass', 120, 0.7);  // clipping modes
    c.dHump = biquad(ctx, 'peaking', 750, 0.9, 0);
    // two gain stages like a real amp: a soft preamp stage, filtering between, then the main clipper
    c.dPre1 = ctx.createGain();
    c.dShaper1 = ctx.createWaveShaper();
    c.dShaper1.oversample = '4x';
    c.dShaper1.curve = curve('stage1');
    c.dInterLp = biquad(ctx, 'lowpass', 6500, 0.6);
    c.dInterHp = biquad(ctx, 'highpass', 110, 0.6);
    c.dPre = ctx.createGain();
    c.dShaper = ctx.createWaveShaper();
    c.dShaper.oversample = '4x';
    c.dDc = biquad(ctx, 'highpass', 25, 0.7);
    c.dScoop = biquad(ctx, 'peaking', 520, 0.8, 0);
    c.dTone = biquad(ctx, 'lowpass', 5000, 0.7);
    c.dDirty = ctx.createGain();
    // Clean mode: a gentle compressor and a tilt EQ, no clipping
    c.dComp = ctx.createDynamicsCompressor();
    c.dComp.knee.value = 10; c.dComp.attack.value = 0.01; c.dComp.release.value = 0.2;
    c.dCompMake = ctx.createGain();
    c.dTiltLo = biquad(ctx, 'lowshelf', 800, null, 0);
    c.dTiltHi = biquad(ctx, 'highshelf', 800, null, 0);
    c.dClean = ctx.createGain(); c.dClean.gain.value = 0;
    c.dLevel = ctx.createGain();
    c.drive.input.connect(c.dHpf); c.dHpf.connect(c.dHump); c.dHump.connect(c.dPre1); c.dPre1.connect(c.dShaper1);
    c.dShaper1.connect(c.dInterLp); c.dInterLp.connect(c.dInterHp); c.dInterHp.connect(c.dPre); c.dPre.connect(c.dShaper);
    c.dShaper.connect(c.dDc); c.dDc.connect(c.dScoop); c.dScoop.connect(c.dTone); c.dTone.connect(c.dDirty); c.dDirty.connect(c.dLevel);
    c.drive.input.connect(c.dComp); c.dComp.connect(c.dCompMake); c.dCompMake.connect(c.dTiltLo); c.dTiltLo.connect(c.dTiltHi);
    c.dTiltHi.connect(c.dClean); c.dClean.connect(c.dLevel);
    c.dLevel.connect(c.drive.wet);

    // amp EQ
    c.amp = makeStage(ctx, false);
    c.eqLow = biquad(ctx, 'lowshelf', 140, null, 0);
    c.eqMid = biquad(ctx, 'peaking', 750, 0.8, 0);
    c.eqHigh = biquad(ctx, 'highshelf', 3000, null, 0);
    c.amp.input.connect(c.eqLow); c.eqLow.connect(c.eqMid); c.eqMid.connect(c.eqHigh); c.eqHigh.connect(c.amp.wet);

    // cabinet (speaker) simulation
    c.cab = makeStage(ctx, false);
    // roughly the response of a closed-back 4×12 with a mic in front of the cone:
    // low resonance, a dip in the boxy low mids, presence peak, cone break-up notch, steep top cut
    var cab = [
      biquad(ctx, 'highpass', 70, 1.0),
      biquad(ctx, 'peaking', 110, 1.3, 3),
      biquad(ctx, 'peaking', 420, 1.0, -3),
      biquad(ctx, 'peaking', 2500, 1.4, 4),
      biquad(ctx, 'peaking', 4300, 2.0, -5),
      biquad(ctx, 'lowpass', 5000, 0.75),
      biquad(ctx, 'lowpass', 5600, 0.55),
      biquad(ctx, 'lowpass', 9000, 0.5)
    ];
    c.cab.input.connect(cab[0]);
    for (var ci = 0; ci < cab.length - 1; ci++) cab[ci].connect(cab[ci + 1]);
    cab[cab.length - 1].connect(c.cab.wet);

    // graphic EQ
    c.geq = makeStage(ctx, false);
    c.geqBands = EQ_FREQS.map(function (f) { return biquad(ctx, 'peaking', f, EQ_Q, 0); });
    c.geqOut = ctx.createGain();
    c.geq.input.connect(c.geqBands[0]);
    for (var gi = 0; gi < c.geqBands.length - 1; gi++) c.geqBands[gi].connect(c.geqBands[gi + 1]);
    c.geqBands[c.geqBands.length - 1].connect(c.geqOut); c.geqOut.connect(c.geq.wet);

    // chorus: two modulated delay lines panned left / right
    c.chorus = makeStage(ctx, true);
    c.chVoices = [];
    [[-0.7, 1], [0.7, 1.17]].forEach(function (v) {
      var dl = ctx.createDelay(0.1); dl.delayTime.value = 0.014;
      var lfo = nativeOsc.call(ctx); lfo.type = 'sine'; lfo.frequency.value = 0.8;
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

    // series: comp → drive → amp → cab → graphic EQ → chorus → delay → reverb
    var order = [c.comp, c.drive, c.amp, c.cab, c.geq, c.chorus, c.delay, c.reverb];
    c.master.input.connect(order[0].input);
    for (var i = 0; i < order.length - 1; i++) order[i].output.connect(order[i + 1].input);
    order[order.length - 1].output.connect(c.master.wet);

    // volume, a safety limiter and a meter
    c.volume = ctx.createGain();
    c.limiter = ctx.createDynamicsCompressor();
    c.limiter.threshold.value = -4; c.limiter.knee.value = 0; c.limiter.ratio.value = 20;
    c.limiter.attack.value = 0.001; c.limiter.release.value = 0.1;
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

    var dt = DRIVE_TYPES[s.drive.type] || DRIVE_TYPES.blues, dv = s.drive.gain / 100;
    c.drive.set(s.drive.on);
    setP(c.dDirty.gain, dt.clean ? 0 : 1, ctx);
    setP(c.dClean.gain, dt.clean ? 1 : 0, ctx);
    if (dt.clean) {
      setP(c.dComp.threshold, lerp(-6, -30, dv), ctx);
      setP(c.dComp.ratio, lerp(1.5, 4, dv), ctx);
      setP(c.dCompMake.gain, dbToGain(lerp(0, 7, dv)), ctx);
      var tilt = toneTilt(s.drive.tone);
      setP(c.dTiltLo.gain, -tilt, ctx);
      setP(c.dTiltHi.gain, tilt, ctx);
    } else {
      if (c.dShaper._type !== s.drive.type) { c.dShaper.curve = curve(s.drive.type); c.dShaper._type = s.drive.type; }
      setP(c.dHpf.frequency, dt.hpf, ctx);
      setP(c.dHpf.Q, dt.hpfQ, ctx);
      setP(c.dHump.frequency, dt.humpF, ctx);
      setP(c.dHump.gain, dt.humpDb, ctx);
      setP(c.dScoop.frequency, dt.scoopF, ctx);
      setP(c.dScoop.Q, dt.scoopQ, ctx);
      setP(c.dScoop.gain, dt.scoopDb, ctx);
      var g = expMap(dt.gainMin, dt.gainMax, dv), g1 = Math.pow(g, dt.split);
      setP(c.dPre1.gain, g1, ctx);
      setP(c.dPre.gain, g / g1, ctx);
      setP(c.dInterHp.frequency, dt.tight, ctx);
      setP(c.dTone.frequency, toneCutoff(dt, s.drive.tone), ctx);
    }
    setP(c.dLevel.gain, dt.trim * Math.pow(s.drive.level / 50, 1.6), ctx);

    c.geq.set(s.eq.on);
    c.geqBands.forEach(function (b, i) { setP(b.gain, clamp(Number(s.eq['b' + i]) || 0, -12, 12), ctx); });
    setP(c.geqOut.gain, dbToGain(clamp(Number(s.eq.level) || 0, -12, 12)), ctx);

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

  // ───────────────────────── guitar string model ─────────────────────────
  // The app plays each note with two oscillators (a triangle and a sawtooth a hair sharper) through
  // a closing low-pass filter. Distorted, a steady sawtooth sounds like a synth. With 「弦モデル」 the
  // triangle of that pair is replaced by a plucked-string model (Karplus–Strong: a burst of pick
  // noise circulating in a delay line one period long, losing its highs a little on every pass)
  // and the sawtooth is left silent. The app's own envelopes, filters, bends, slides and vibrato
  // still act on it, because the model follows the oscillator's frequency as it changes.
  var SOURCE_KEY = 'tabcraft_fx_source_v2';
  var SOURCES = ['clean', 'muted', 'string', 'synth'];
  var SOURCE_LABEL = { clean: '🎸 エレキ (クリーン)', muted: '🔇 エレキ (ミュート)', string: '〰 弦モデル', synth: '🎹 シンセ' };
  var source = lsGet(SOURCE_KEY);
  if (SOURCES.indexOf(source) < 0) source = 'clean';

  var STRING_WORKLET = [
    'class TcString extends AudioWorkletProcessor {',
    '  constructor(o) {',
    '    super();',
    '    var p = (o && o.processorOptions) || {};',
    '    this.t0 = p.start || 0; this.t1 = Infinity;',
    '    this.mask = 8191; this.buf = new Float32Array(8192);',
    '    this.w = 0; this.lp = 0; this.started = false; this.click = 0; this.clickLp = 0;',
    '    this.port.onmessage = (e) => { var d = e.data || {}; if (typeof d.stop === "number") this.t1 = d.stop; };',
    '  }',
    '  setup(f) {',
    '    this.a = Math.min(0.95, 0.45 + f / 2500);',          // loop low-pass: darker on low strings
    '    this.fd = (1 - this.a) / this.a;',                    // its delay, taken off the loop length
    '    var t60 = Math.max(1.5, Math.min(7, 450 / f));',      // low notes ring longer
    '    this.g = Math.pow(10, -3 / (t60 * f));',
    '  }',
    '  excite(f) {',
    '    var P = Math.max(2, sampleRate / f), L = Math.ceil(P) + 4, off = Math.max(1, Math.round(P * 0.12));',
    '    var n = L + off, ex = new Float32Array(n), lp = 0, mean = 0, peak = 0;',
    '    for (var i = 0; i < n; i++) { lp += 0.7 * ((Math.random() * 2 - 1) - lp); ex[i] = lp; }',
    '    var e = new Float32Array(L);',                        // pick position: comb out the harmonics
    '    for (var i = 0; i < L; i++) { e[i] = ex[i + off] - ex[i]; mean += e[i]; }',
    '    mean /= L;',
    '    for (var i = 0; i < L; i++) { e[i] -= mean; peak = Math.max(peak, Math.abs(e[i])); }',
    '    var k = peak > 0 ? 0.9 / peak : 0;',
    '    for (var i = 0; i < L; i++) this.buf[(this.w - L + i) & this.mask] = e[i] * k;',
    '    this.click = 1; this.clickDecay = Math.exp(-1 / (0.003 * sampleRate));',
    '  }',
    '  process(inputs, outputs) {',
    '    var out = outputs[0][0], n = out.length, inp = inputs[0] && inputs[0][0];',
    '    var sr = sampleRate, t = currentTime, buf = this.buf, mask = this.mask;',
    '    if (t >= this.t1) return false;',
    '    if (t + n / sr <= this.t0) return true;',
    '    for (var i = 0; i < n; i++) {',
    '      var ti = t + i / sr;',
    '      if (ti < this.t0 || ti >= this.t1) { out[i] = 0; continue; }',
    '      var f = inp && inp.length ? inp[i] : 440;',
    '      if (!(f > 20)) f = 20; else if (f > sr / 4) f = sr / 4;',
    '      if (!this.started) { this.started = true; this.setup(f); this.excite(f); }',
    '      else if ((i & 31) === 0) this.setup(f);',
    '      var r = this.w - Math.max(2, sr / f - this.fd), ri = Math.floor(r), fr = r - ri;',
    '      var x0 = buf[ri & mask], x = x0 + (buf[(ri + 1) & mask] - x0) * fr;',
    '      this.lp += this.a * (x - this.lp);',
    '      buf[this.w & mask] = this.lp * this.g;',
    '      this.w++;',
    '      var c = 0;',
    '      if (this.click > 1e-4) {',                          // the pick hitting the string
    '        this.clickLp += 0.45 * ((Math.random() * 2 - 1) - this.clickLp);',
    '        c = this.clickLp * this.click * 0.3; this.click *= this.clickDecay;',
    '      }',
    '      out[i] = (x + c) * 4.5;',
    '    }',
    '    return true;',
    '  }',
    '}',
    'registerProcessor("tc-string", TcString);'
  ].join('\n');
  var workletUrl = null;
  function loadStringModel(ctx) {
    if (!ctx.audioWorklet || typeof window.AudioWorkletNode !== 'function') return;
    try {
      workletUrl = workletUrl || URL.createObjectURL(new Blob([STRING_WORKLET], { type: 'application/javascript' }));
      ctx.audioWorklet.addModule(workletUrl).then(function () { ctx._tcStringReady = true; }, function (e) {
        if (window.console) console.warn('[TabCraft FX] string model unavailable:', e);
      });
    } catch (e) {}
  }


  // ───────────────────────── sampled electric guitar ─────────────────────────
  // 「エレキ (クリーン)」「エレキ (ミュート)」: real recorded notes of the General MIDI electric guitars
  // from the MusyngKite soundfont (gleitz/midi-js-soundfonts), loaded with soundfont-player.
  // Each app note plays the nearest recorded note; its playback rate follows the app's frequency
  // automation, so bends, slides and vibrato still sound. While the samples load (or if they
  // cannot be loaded, e.g. offline) notes use the string model instead.
  var SAMPLE_INSTR = { clean: 'electric_guitar_clean', muted: 'electric_guitar_muted' };
  var SAMPLE_GAIN = { clean: 2.9, muted: 2.3 };
  // The clean recording is bright and twangy (a hard pick near the bridge: a sharp "bing" on every
  // note). Played clean, without a drive to round it off, that read as plucked and hard rather than
  // a soft clean tone. For it: a fixed low-pass on the recording (like a neck pickup with the tone
  // knob down a little), the app's dulling filter opened less (×3.5 instead of ×6, so the note
  // mellows as it rings), a slower attack that rounds off the pick click, and a smaller pick accent.
  // The twang was strongest on the low strings (their 1–3 kHz harmonics are loud and the low-pass
  // let them through), so low notes get a lower cutoff, a steeper low-pass (its second stage sits
  // at the cutoff on low notes and moves up out of the way, ×4, on high ones),
  // and a slower attack with almost no pick accent. Values go smoothly from E2 (82 Hz) to E4.
  var SAMPLE_SOFT = {
    clean: { open: 3.5, lpMin: 950, lpMax: 3400, lpMul: 7,
      attackLo: 0.018, attackHi: 0.009, accentLo: 0.95, accentHi: 0.86 },
    muted: { open: 6, lpMin: 0 }
  };
  function softFor(key) { return SAMPLE_SOFT[key] || SAMPLE_SOFT.muted; }
  // per-note values: low (≤ 82 Hz) → high (≥ 330 Hz), on a log-frequency scale
  function softNote(soft, f0) {
    if (!soft.lpMin) return { attack: 0, accent: 0.72 };
    var x = Math.max(0, Math.min(1, Math.log2(f0 / 82.4) / 2));
    return {
      lp: Math.max(soft.lpMin, Math.min(soft.lpMax, f0 * soft.lpMul)),
      lp2: Math.max(soft.lpMin, Math.min(soft.lpMax, f0 * soft.lpMul)) * (1 + 3 * x),
      attack: soft.attackLo + (soft.attackHi - soft.attackLo) * x,
      accent: soft.accentLo + (soft.accentHi - soft.accentLo) * x
    };
  }
  var SAMPLE_URLS = [
    function (name) { return 'https://gleitz.github.io/midi-js-soundfonts/MusyngKite/' + name + '-mp3.js'; },
    function (name) { return 'https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/MusyngKite/' + name + '-mp3.js'; }
  ];
  var bank = {}; // instrument key → { status: 'loading' | 'ready' | 'error', buffers, keys }
  var libPromise = null;

  function scriptBase() {
    var cur = document.currentScript && document.currentScript.src;
    return cur ? cur.replace(/[^/]*$/, '') : 'ui/';
  }
  var UI_BASE = scriptBase();

  function loadLibrary() {
    if (window.Soundfont) return Promise.resolve(window.Soundfont);
    if (libPromise) return libPromise;
    libPromise = new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = UI_BASE + 'vendor/soundfont-player.min.js';
      sc.onload = function () { window.Soundfont ? resolve(window.Soundfont) : reject(new Error('soundfont-player missing')); };
      sc.onerror = function () { libPromise = null; reject(new Error('soundfont-player failed to load')); };
      (document.head || document.documentElement).appendChild(sc);
    });
    return libPromise;
  }

  // The soundfont file (about 2.5 MB) is kept in Cache Storage after the first download, so it
  // loads instantly afterwards and also works offline. soundfont-player is then given a blob: URL
  // of it (ending in "#….js" so it reads it as a MIDI.js soundfont).
  var SAMPLE_CACHE = 'tabcraft-guitar-samples-v1';
  function fetchSoundfont(url) {
    var fromNet = function () {
      return fetch(url, { mode: 'cors', credentials: 'omit' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
        return r;
      });
    };
    var got = window.caches
      ? caches.open(SAMPLE_CACHE).then(function (c) {
        return c.match(url).then(function (hit) {
          if (hit) return hit;
          return fromNet().then(function (r) { c.put(url, r.clone()).catch(function () {}); return r; });
        });
      }, fromNet)
      : fromNet();
    return got.then(function (r) { return r.text(); }).then(function (text) {
      if (text.indexOf('MIDI.Soundfont') < 0) throw new Error('not a soundfont: ' + url);
      return URL.createObjectURL(new Blob([text], { type: 'application/javascript' })) + '#' + url.replace(/^.*\//, '');
    });
  }

  function sampleReady(key) { return !!(bank[key] && bank[key].status === 'ready'); }

  function loadSamples(key, ctx) {
    if (!SAMPLE_INSTR[key] || (bank[key] && bank[key].status !== 'error')) return;
    var entry = bank[key] = { status: 'loading' };
    refresh();
    var name = SAMPLE_INSTR[key];
    loadLibrary().then(function (Soundfont) {
      var tryUrl = function (i) {
        return fetchSoundfont(SAMPLE_URLS[i](name)).then(function (local) {
          // destination: the effects chain input, like everything else the app plays
          return Soundfont.instrument(ctx, local, { destination: ctx.destination });
        })
          .then(function (inst) {
            var buffers = inst.buffers || {};
            var keys = Object.keys(buffers).map(Number).filter(function (k) { return isFinite(k) && buffers[k]; }).sort(function (a, b) { return a - b; });
            if (!keys.length) throw new Error('no samples');
            return measureTuning(buffers, keys).then(function (m) { return { buffers: buffers, keys: keys, tune: m.tune, norm: m.norm, onset: m.onset }; });
          })
          .catch(function (e) { if (i + 1 < SAMPLE_URLS.length) return tryUrl(i + 1); throw e; });
      };
      return tryUrl(0);
    }).then(function (r) {
      entry.buffers = r.buffers; entry.keys = r.keys; entry.tune = r.tune; entry.norm = r.norm; entry.onset = r.onset; entry.status = 'ready';
      refresh();
    }, function (e) {
      entry.status = 'error';
      if (window.console) console.warn('[TabCraft FX] guitar samples unavailable:', e);
      refresh();
      if (source === key) toast('⚠ ギターのサンプル音源を読み込めませんでした（弦モデルで再生します）');
    });
  }

  // Some recorded notes are a little out of tune (up to about 20 cents). Measure each one once
  // (autocorrelation around the expected period, early in the note) and correct it when playing.
  function measureTuning(buffers, keys) {
    var tune = {}, norm = {}, onset = {}, list = keys.filter(function (k) { return k >= 28 && k <= 100; }), i = 0;
    return new Promise(function (resolve) {
      var step = function () {
        var until = Date.now() + 12;
        while (i < list.length && Date.now() < until) {
          var k = list[i++];
          try { tune[k] = pitchRatio(buffers[k], 440 * Math.pow(2, (k - 69) / 12)); } catch (e) { tune[k] = 1; }
          try { onset[k] = attackTime(buffers[k]); } catch (e) { onset[k] = 0; }
          try { norm[k] = loudness(buffers[k], onset[k]); } catch (e) { norm[k] = 1; }
        }
        if (i < list.length) setTimeout(step, 0); else resolve({ tune: tune, norm: norm, onset: onset });
      };
      step();
    });
  }
  // The recordings are quiet and uneven from note to note: bring each one to the same loudness
  // (RMS of its first 0.4 s), within limits.
  function loudness(buf, from) {
    var d = buf.getChannelData(0), st = Math.floor((from || 0) * buf.sampleRate);
    var n = Math.min(d.length - st, Math.floor(0.4 * buf.sampleRate)), sum = 0;
    for (var j = st; j < st + n; j++) sum += d[j] * d[j];
    var rms = Math.sqrt(sum / Math.max(1, n));
    return rms > 1e-5 ? Math.max(0.5, Math.min(80, 0.25 / rms)) : 1;
  }
  // The recordings begin with 3–21 ms of silence, different for every note. The app starts each
  // note exactly when the previous one on that string ends, so that silence left a small hole at
  // every note (choppy fast rhythm playing) and made the strings of a chord start unevenly.
  // Playback starts each recording at its attack instead (1.5 ms before it).
  function attackTime(buf) {
    var d = buf.getChannelData(0), sr = buf.sampleRate, n = Math.min(d.length, Math.floor(0.25 * sr)), pk = 0, j;
    for (j = 0; j < n; j++) { var a = Math.abs(d[j]); if (a > pk) pk = a; }
    if (!(pk > 0)) return 0;
    for (j = 0; j < n; j++) if (Math.abs(d[j]) > pk * 0.05) break;
    return Math.max(0, Math.min(0.05, j / sr - 0.0015));
  }
  function pitchRatio(buf, f) {
    var d = buf.getChannelData(0), sr = buf.sampleRate;
    var st = Math.floor(0.1 * sr), n = Math.min(Math.floor(0.22 * sr), d.length - st - Math.ceil(sr / f * 1.1) - 2);
    if (n < sr * 0.05) return 1;
    var P = sr / f, lo = Math.floor(P * 0.94), hi = Math.ceil(P * 1.06), ac = {}, best = -Infinity, bl = 0;
    for (var L = lo - 1; L <= hi + 1; L++) {
      var s = 0;
      for (var j = st; j < st + n; j++) s += d[j] * d[j + L];
      ac[L] = s;
      if (L >= lo && L <= hi && s > best) { best = s; bl = L; }
    }
    if (bl <= lo || bl >= hi || !(best > 0)) return 1;
    var a = ac[bl - 1], c = ac[bl + 1], den = a - 2 * best + c;
    var lag = bl + (den !== 0 ? (a - c) / (2 * den) : 0);
    var ratio = (sr / lag) / f, cents = 1200 * Math.log2(ratio);
    return Math.abs(cents) < 60 ? ratio : 1;
  }

  function nearestKey(keys, midi) {
    var best = keys[0];
    for (var i = 0; i < keys.length; i++) if (Math.abs(keys[i] - midi) < Math.abs(best - midi)) best = keys[i];
    return best;
  }

  // The voice the next note will use, decided when the note starts.
  function voiceKind(ctx) {
    if (SAMPLE_INSTR[source] && sampleReady(source)) return 'sample';
    if ((source === 'string' || SAMPLE_INSTR[source]) && ctx._tcStringReady) return 'string';
    return null;
  }

  // The app's note filter closes down to about 1.6× the note's pitch to imitate a dulling string.
  // Recorded notes already dull by themselves, so for them that filter is opened up: every frequency
  // the app sets on it is multiplied ×6. (This is done on the automation calls themselves: an earlier
  // version drove the cutoff from a source node at audio rate, which made the browser recompute the
  // filter on every sample and, note after note, overloaded the audio thread until playback broke up.)
  function makeOpenedFilter(ctx, voice) {
    var f = Native.prototype.createBiquadFilter.call(ctx);
    voice._opened = true;
    var open = softFor(source).open;
    watchFilter(ctx, voice, f.frequency, open);
    f.frequency.value = 350 * open;
    return f;
  }
  // The string model keeps the app's filter as it is; only its envelope is taken over.
  function makeWatchedFilter(ctx, voice) {
    var f = Native.prototype.createBiquadFilter.call(ctx);
    voice._watched = true;
    watchFilter(ctx, voice, f.frequency, 1);
    return f;
  }
  function watchFilter(ctx, voice, param, scale) {
    // A palm-muted note is the only one whose filter closes 0.12 s after the pick: note it, so the
    // chug can be held until the next pick (see _applyStop).
    var t0 = null, AP = AudioParam.prototype;
    if (scale !== 1) {
      Object.defineProperty(param, 'value', {
        configurable: true,
        get: function () { return Object.getOwnPropertyDescriptor(AP, 'value').get.call(param) / scale; },
        set: function (v) { Object.getOwnPropertyDescriptor(AP, 'value').set.call(param, v * scale); }
      });
      param.linearRampToValueAtTime = function (v, t) { return AP.linearRampToValueAtTime.call(param, v * scale, t); };
      param.setTargetAtTime = function (v, t, tc) { return AP.setTargetAtTime.call(param, v * scale, t, tc); };
    }
    param.setValueAtTime = function (v, t) { if (t0 == null) t0 = t; return AP.setValueAtTime.call(param, v * scale, t); };
    param.exponentialRampToValueAtTime = function (v, t) {
      if (voice._pm == null && t0 != null) voice._pm = Math.abs(t - t0 - 0.12) < 1e-4;
      // the string model through the app's muted-note filter (down to ~260 Hz) all but vanished
      // behind the drive's low cut: keep a muted chug's body (~800 Hz and up) audible
      if (voice._pm && voice._watched) v = Math.max(v, 800);
      return AP.exponentialRampToValueAtTime.call(param, v * scale, t);
    };
    // the app creates three gains after this filter; the third is the note's volume envelope
    ctx._tcEnvVoice = voice; ctx._tcEnvCount = 0;
  }

  // The app's note envelope fades every note out over its last quarter, reaching silence
  // (−50 dB) just after the next note starts. In fast rhythm playing (8th-note backing) that left
  // a ~30 ms dip below −20 dB at every note: choppy, unlike a strummed guitar whose chord rings until
  // the next strum. For recorded notes the envelope is taken over: the app's automation on it is
  // recorded (not applied); attack, peak (accents and ghost notes stay as the app sets them) and the
  // pick transient are kept, then the note holds until the next one begins and fades out quickly
  // by the time the app stops it.
  function takeEnvelope(gainNode, voice) {
    var param = gainNode.gain, events = [];
    voice._env = { param: param, events: events, node: gainNode };
    ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime'].forEach(function (m) {
      param[m] = function (v, t) { events.push({ m: m, v: v, t: t }); return param; };
    });
    param.setTargetAtTime = function (v, t, tc) { events.push({ m: 'setTargetAtTime', v: v, t: t, tc: tc }); return param; };
    param.cancelScheduledValues = function () { events.length = 0; return param; };
  }
  function replayEnvelope(env) {
    env.events.forEach(function (e) {
      try {
        if (e.m === 'setTargetAtTime') AudioParam.prototype.setTargetAtTime.call(env.param, e.v, e.t, e.tc);
        else AudioParam.prototype[e.m].call(env.param, e.v, e.t);
      } catch (er) {}
    });
  }
  // Called once start and stop times are known. Falls back to the app's own envelope when the
  // recorded one does not look like the app's note envelope.
  function shapeEnvelope(env, start, stopAt, hold, soft) {
    var ev = env.events, P = AudioParam.prototype, param = env.param;
    var peak = 0, tPeak = 0;
    ev.forEach(function (e) { if (e.m !== 'setTargetAtTime' && e.v > peak) { peak = e.v; tPeak = e.t; } });
    var first = ev[0];
    if (!first || first.m !== 'setValueAtTime' || !(peak > 0.01) || !(tPeak > start - 1e-6) || !(stopAt > tPeak + 0.04)) { replayEnvelope(env); return; }
    var accent = (soft && soft.accent) || 0.72;
    // a softer attack: reach the peak no sooner than `attack` after the note starts
    if (soft && soft.attack) tPeak = Math.max(tPeak, Math.min(first.t + soft.attack, stopAt - 0.05));
    var end = stopAt - 0.03;                           // the app's own end of the note
    var tD = Math.min(tPeak + 0.06, end - 0.02);       // end of the pick transient
    // the app ends a note at 1.18× its length: fade from where the next note starts, over ~35 ms
    // (like the string being picked again), so a chord change does not smear
    var fadeAt = Math.max(tD + 0.01, start + 0.85 * (end - start));
    var fadeEnd = Math.max(fadeAt + 0.012, Math.min(stopAt - 0.008, fadeAt + 0.035));
    try {
      P.setValueAtTime.call(param, Math.max(1e-4, first.v), first.t);
      P.linearRampToValueAtTime.call(param, peak, tPeak);
      P.exponentialRampToValueAtTime.call(param, peak * accent, tD);
      P.exponentialRampToValueAtTime.call(param, peak * (hold || 0.55), fadeAt);
      P.linearRampToValueAtTime.call(param, 0, fadeEnd);
      env.shaped = true;
    } catch (e) { replayEnvelope(env); }
  }
  function pendingVoice(ctx) {
    var p = ctx._tcLastOsc;
    for (var i = 0; p && i < 4; i++, p = p._prev) {
      if (p._type === 'triangle' && p._next && p._next._type === 'sawtooth' && !p._mode && !p._opened && !p._watched) return p;
    }
    return null;
  }

  // Stands in for an OscillatorNode. Its frequency is a ConstantSourceNode's offset, so every
  // automation call and every connection into it (vibrato) works as on a real oscillator, and
  // what plays is decided at start(): the string model, nothing, or a real oscillator.
  function OscProxy(ctx) {
    this.context = ctx;
    this._carrier = ctx.createConstantSource();
    this._carrier.offset.value = 440;
    this.frequency = this._carrier.offset;
    var self0 = this, fp = this.frequency;
    fp.setValueAtTime = function (v, t) {
      if (self0._baseF == null && isFinite(v)) self0._baseF = v;
      return AudioParam.prototype.setValueAtTime.call(fp, v, t);
    };
    this.detune = ctx.createGain().gain; // accepted, not used by the app
    this.detune.value = 0;
    this._out = ctx.createGain();
    this._type = 'sine';
    this._mode = null; this._node = null; this._stopAt = null; this.onended = null;
    var prev = ctx._tcLastOsc || null;
    this._prev = prev; this._next = null;
    if (prev) prev._next = this;
    ctx._tcLastOsc = this;
    // Only the last few are ever looked at (pairing a note's two oscillators). Cut the chain behind
    // them: otherwise every note ever played stayed reachable from the context, and with it the
    // app's nodes for that note (through the envelope this script keeps a hold of), which stayed
    // connected and were processed for good. The load grew with every note until the sound broke up.
    for (var q = this, i = 0; q && i < 6; i++) q = q._prev;
    if (q) { q._prev = null; if (q._next) q._next._prev = null; }
  }
  Object.defineProperty(OscProxy.prototype, 'type', {
    get: function () { return this._type; },
    set: function (v) { this._type = String(v); }
  });
  OscProxy.prototype.connect = function () { return this._out.connect.apply(this._out, arguments); };
  OscProxy.prototype.disconnect = function () { try { return this._out.disconnect.apply(this._out, arguments); } catch (e) {} };
  OscProxy.prototype.setPeriodicWave = function (w) { this._wave = w; this._type = 'custom'; };
  OscProxy.prototype.addEventListener = function (type, fn) { if (type === 'ended') this._endedFn = fn; };
  OscProxy.prototype.removeEventListener = function () { this._endedFn = null; };
  OscProxy.prototype.start = function (when) {
    if (this._mode) return;
    var ctx = this.context, self = this;
    when = Math.max(ctx.currentTime, Number(when) || 0);
    this._startAt = when;
    // The app's guitar note = a triangle immediately followed by a sawtooth.
    if (this._type === 'triangle' && this._next && this._next._type === 'sawtooth') this._mode = voiceKind(ctx) || 'osc';
    else if (this._type === 'sawtooth' && this._prev && this._prev._type === 'triangle' && (this._prev._mode === 'string' || this._prev._mode === 'sample')) this._mode = 'mute';
    else this._mode = 'osc';
    if (this._mode === 'mute') {
      // Chrome keeps a source node that was never started alive, with everything it is connected
      // to: the app's filter and gains for this note would go on being processed for good, so every
      // note added load until the audio broke up. Start and end it at once.
      try { this._carrier.start(when); this._carrier.stop(when); } catch (e) {}
      return;
    }
    try { this._carrier.start(); } catch (e) {}
    if (this._mode === 'sample') {
      try {
        var b = bank[source], f0 = this._baseF || this.frequency.value || 440;
        var key = nearestKey(b.keys, Math.round(69 + 12 * Math.log2(f0 / 440)));
        var src = ctx.createBufferSource();
        src.buffer = b.buffers[key];
        // playback rate = current frequency / the recorded note's frequency
        src.playbackRate.value = 0;
        var ratio = ctx.createGain(); ratio.gain.value = 1 / (440 * Math.pow(2, (key - 69) / 12) * ((b.tune && b.tune[key]) || 1));
        this._carrier.connect(ratio); ratio.connect(src.playbackRate);
        var lvl = ctx.createGain(); lvl.gain.value = (SAMPLE_GAIN[source] || 1) * ((b.norm && b.norm[key]) || 1);
        var soft = softNote(softFor(source), f0);
        if (soft.lp) {
          // fixed (never automated) two-stage low-pass: costs nothing per sample beyond the
          // filters themselves
          var mk = function (fc) {
            var lp = Native.prototype.createBiquadFilter.call(ctx);
            lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = Math.min(fc, ctx.sampleRate * 0.45);
            return lp;
          };
          var lp1 = mk(soft.lp), lp2 = mk(soft.lp2);
          src.connect(lp1); lp1.connect(lp2); lp2.connect(lvl);
        } else src.connect(lvl);
        lvl.connect(this._out);
        this._soft = soft;
        src.start(when, (b.onset && b.onset[key]) || 0);
        this._node = src;
      } catch (e) {
        this._mode = ctx._tcStringReady ? 'string' : 'osc';
      }
    }
    if (this._mode === 'string') {
      try {
        this._node = new AudioWorkletNode(ctx, 'tc-string', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { start: when } });
        this._carrier.connect(this._node);
        this._node.connect(this._out);
      } catch (e) {
        this._mode = 'osc';
      }
    }
    if (this._mode === 'osc') {
      var o = nativeOsc.call(ctx);
      if (this._type === 'custom' && this._wave) o.setPeriodicWave(this._wave); else o.type = this._type;
      o.frequency.value = 0;
      this._carrier.connect(o.frequency);
      o.connect(this._out);
      o.onended = function (ev) {
        if (typeof self.onended === 'function') self.onended(ev);
        if (typeof self._endedFn === 'function') self._endedFn(ev);
      };
      o.start(when);
      this._node = o;
    }
    if (this._env && this._mode !== 'sample' && this._mode !== 'string') { replayEnvelope(this._env); this._env = null; }
    if (this._stopAt != null) this._applyStop();
  };
  OscProxy.prototype.stop = function (when) {
    this._stopAt = when == null ? this.context.currentTime : Math.max(this.context.currentTime, Number(when) || 0);
    if (this._mode) this._applyStop();
  };
  OscProxy.prototype._applyStop = function () {
    var t = this._stopAt;
    var env = this._env;
    if (env && (this._mode === 'sample' || this._mode === 'string')) {
      if (!env.done) {
        env.done = true; env.start = this._startAt;
        var hold;
        if (this._pm) {
          // The app ends a palm-muted note at 0.68× its length (at most 0.2 s), so in 8th-note
          // chugging each one went silent ~70 ms before the next pick. Through a distortion a
          // muted string keeps sounding, damped, until it is picked again: hold it to the same
          // point as an open note (1.18× its length), quieter, then fade.
          var len = t - 0.03 - this._startAt;
          var beat = len < 0.199 ? len / 0.68 : Math.min(0.6, len * 1.6);
          t = this._startAt + 1.18 * beat + 0.03;
          this._stopAt = t;
          hold = 0.42;
        }
        shapeEnvelope(env, this._startAt, t, hold, this._mode === 'sample' ? this._soft : null);
      }
      else if (env.shaped) {
        // stopped early (■ / jump): fade out right away
        try {
          var P = AudioParam.prototype, now = this.context.currentTime;
          if (P.cancelAndHoldAtTime) P.cancelAndHoldAtTime.call(env.param, now); else P.cancelScheduledValues.call(env.param, now);
          P.linearRampToValueAtTime.call(env.param, 0, Math.min(t, now + 0.015));
        } catch (e) {}
      }
    }
    try {
      if (this._mode === 'string') this._node.port.postMessage({ stop: t });
      else if (this._mode === 'osc' || this._mode === 'sample') this._node.stop(t);
      if (this._mode !== 'mute') this._carrier.stop(t + 0.05);
    } catch (e) {}
    if (env && env.node) this._scheduleRelease();
  };
  // Once a note is over, unplug its envelope (the last of the app's nodes for the note) from the
  // mix. Left connected, a finished note's nodes are still processed until the browser gets round
  // to collecting them, and in long fast passages that load piled up until the sound broke up.
  OscProxy.prototype._scheduleRelease = function () {
    var self = this;
    if (this._releaseTimer) clearTimeout(this._releaseTimer);
    var wait = Math.max(0, this._stopAt - this.context.currentTime) + 0.25;
    this._releaseTimer = setTimeout(function () {
      self._releaseTimer = null;
      if (self.context.currentTime < self._stopAt + 0.1) { self._scheduleRelease(); return; }
      var env = self._env;
      try { if (env && env.node) env.node.disconnect(); } catch (e) {}
      try { self._out.disconnect(); } catch (e) {}
      if (env) env.node = null;
    }, wait * 1000);
  };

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
        loadStringModel(this);
        if (SAMPLE_INSTR[source]) loadSamples(source, this);
      }
      createOscillator() {
        if (voiceKind(this)) return new OscProxy(this);
        return super.createOscillator();
      }
      createBiquadFilter() {
        this._tcEnvVoice = null;
        var kind = voiceKind(this), v = kind ? pendingVoice(this) : null;
        if (v) return kind === 'sample' ? makeOpenedFilter(this, v) : makeWatchedFilter(this, v);
        return super.createBiquadFilter();
      }
      createGain() {
        var g = super.createGain(), v = this._tcEnvVoice;
        if (v && ++this._tcEnvCount === 3) { this._tcEnvVoice = null; if (!v._mode) takeEnvelope(g, v); }
        return g;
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
    // same voice layout as the app: triangle + slightly sharp sawtooth → low-pass → envelope
    var a = ctx.createOscillator(), b = ctx.createOscillator(), ga = ctx.createGain(), gb = ctx.createGain();
    var lp = ctx.createBiquadFilter(), g = ctx.createGain();
    a.type = 'triangle'; b.type = 'sawtooth';
    a.frequency.setValueAtTime(f, t); b.frequency.setValueAtTime(f * 1.0015, t);
    ga.gain.value = 0.72; gb.gain.value = 0.3;
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(9000, f * 7.5), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(260, f * 1.6), t + dur * 0.85);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.38 * vel, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.22 * vel, t + Math.min(0.085, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    a.connect(ga).connect(lp); b.connect(gb).connect(lp); lp.connect(g).connect(dest);
    a.start(t); b.start(t); a.stop(t + dur + 0.03); b.stop(t + dur + 0.03);
  }
  var auditionCtx = null;
  function audition() {
    var c = liveChain(), ctx = c && c.ctx;
    if (!ctx) { auditionCtx = auditionCtx || new FXAudioContext(); ctx = auditionCtx; }
    try { if (ctx.state !== 'running') ctx.resume(); } catch (e) {}
    if (SAMPLE_INSTR[source]) loadSamples(source, ctx);
    var t = ctx.currentTime + 0.06, dest = ctx.destination, q = 0.2;
    // E5 power chord ×2, G5, A5 (let ring), then an open E major strum
    var riff = [[[40, 47, 52], 0, q], [[40, 47, 52], 1, q], [[43, 50, 55], 2, q * 1.5], [[45, 52, 57], 3.5, q * 2.5]];
    riff.forEach(function (r) { r[0].forEach(function (m) { pluck(ctx, dest, m, t + r[1] * q, r[2] + 0.05, 1); }); });
    var s = t + 6.5 * q;
    [40, 47, 52, 56, 59, 64].forEach(function (m, i) { pluck(ctx, dest, m, s + i * 0.022, 2.2, 0.8); });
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
    '.tfx-srcbar{margin-bottom:8px}',
    '.tfx-srcstatus{font-size:11.5px;color:var(--tc-text-2,#a3a3b0);margin-left:4px}',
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
    '.tfx-seg{display:flex;flex-wrap:wrap;gap:3px;justify-content:center;max-width:230px}',
    '.tfx-seg button{appearance:none;border:1px solid rgba(255,255,255,.22);background:rgba(0,0,0,.25);color:#eee;border-radius:6px;height:22px;padding:0 6px;font:inherit;font-size:10.5px;font-weight:700;cursor:pointer}',
    '.tfx-seg button[aria-pressed="true"]{background:var(--c);color:#111;border-color:transparent}',
    '.tfx-pedal.tfx-eqpedal{flex:2 1 460px}',
    '.tfx-eq{display:flex;flex-direction:column;gap:8px;width:100%}',
    '.tfx-eqcurve{width:100%;height:84px;border-radius:8px;display:block}',
    '.tfx-eqsliders{display:flex;justify-content:space-between;gap:2px}',
    '.tfx-eqband{display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;min-width:0;cursor:pointer}',
    '.tfx-eqband.tfx-eqlevel{margin-left:8px;padding-left:8px;border-left:1px solid rgba(255,255,255,.15)}',
    '.tfx-eqband input{writing-mode:vertical-lr;direction:rtl;width:22px;height:110px;margin:0;accent-color:var(--c);cursor:ns-resize}',
    '.tfx-eqval{font-size:10px;font-family:var(--tc-mono,monospace);opacity:.75;white-space:nowrap}',
    '.tfx-eqhz{font-size:10.5px;font-weight:700;opacity:.85}',
    '.tfx-eqtools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:10.5px;opacity:.8}',
    '.tfx-btn.tfx-small{height:24px;padding:0 9px;font-size:11px}',
    '.tfx-fs{appearance:none;margin-top:auto;width:46px;height:30px;border-radius:8px;border:1px solid rgba(0,0,0,.6);cursor:pointer;',
    'background:linear-gradient(180deg,#d7d8dd,#8d8f96);box-shadow:0 3px 0 #3c3d42,inset 0 1px 0 #fff;color:#222;font-size:10px;font-weight:800}',
    '.tfx-fs:active{transform:translateY(2px);box-shadow:0 1px 0 #3c3d42}',
    '.tfx-foot{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;color:var(--tc-text-3,#6e6e7c);font-size:11.5px}',
    '.tfx-foot .tfx-sp{flex:1}',
    '@media (max-width:640px){#tfx-panel{top:8px;max-height:calc(100vh - 16px)}.tfx-pedal{min-width:120px}}'
  ].join('\n');

  var PEDALS = [
    { key: 'comp', name: 'コンプ', en: 'COMP', color: '#3b82f6', knobs: [['sustain', 'サステイン'], ['level', 'レベル']], tip: '音量をそろえて伸びを良くします' },
    { key: 'drive', name: 'ドライブ', en: 'DRIVE', color: '#f97316', knobs: [['gain', 'Drive'], ['tone', 'Tone'], ['level', 'Level']], types: true, tip: '音を歪ませます (モードを選ぶと Drive / Tone / Level がそのモードの標準の位置になります)' },
    { key: 'amp', name: 'アンプEQ', en: 'AMP', color: '#a3a3a3', knobs: [['bass', 'ベース'], ['mid', 'ミドル'], ['treble', 'トレブル']], tip: '低音・中音・高音のバランス' },
    { key: 'cab', name: 'キャビネット', en: 'CAB', color: '#8b5cf6', knobs: [], tip: 'スピーカーを通したような丸い音にします (歪みと一緒に使うと自然)' },
    { key: 'eq', name: 'イコライザー', en: 'GRAPHIC EQ', color: '#14b8a6', knobs: [], eq: true, tip: '9バンドのグラフィックEQ (63Hz〜16kHz、±12dB、0.5dB刻み)' },
    { key: 'chorus', name: 'コーラス', en: 'CHORUS', color: '#06b6d4', knobs: [['rate', 'スピード'], ['depth', '深さ'], ['mix', 'ミックス']], tip: '音に揺れと広がりを加えます' },
    { key: 'delay', name: 'ディレイ', en: 'DELAY', color: '#22c55e', knobs: [['time', 'タイム'], ['feedback', 'リピート'], ['mix', 'ミックス']], tip: 'やまびこのように音を繰り返します' },
    { key: 'reverb', name: 'リバーブ', en: 'REVERB', color: '#ec4899', knobs: [['decay', '残響'], ['mix', 'ミックス']], tip: '部屋やホールの響きを加えます' },
    { key: 'master', name: 'マスター', en: 'MASTER', color: '#eab308', knobs: [['volume', '音量']], noSwitch: true, tip: '全体の音量' }
  ];

  function knobText(pk, kk, v) {
    if (pk === 'drive' && kk === 'tone') {
      var dt = DRIVE_TYPES[state.drive.type] || DRIVE_TYPES.blues;
      if (dt.clean) { var t = Math.round(toneTilt(v) * 10) / 10; return (t > 0 ? '+' : '') + t + 'dB'; }
      var f = toneCutoff(dt, v);
      return f >= 1000 ? (f / 1000).toFixed(1) + 'kHz' : Math.round(f) + 'Hz';
    }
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

    var srcBar = el('div', 'tfx-presets tfx-srcbar');
    srcBar.appendChild(el('span', 'tfx-lbl', '音源'));
    ui.srcBtns = {};
    SOURCES.forEach(function (k) {
      var b = el('button', 'tfx-chip', SOURCE_LABEL[k]); b.type = 'button';
      b.title = {
        clean: '本物のエレキギター (クリーン) を録音したサンプル音源。初回はネットから読み込みます (約2.5MB)',
        muted: 'ブリッジミュートしたエレキギターのサンプル音源。初回はネットから読み込みます',
        string: '弦をはじく振動を計算して鳴らす音 (オフラインでも使えます)',
        synth: 'アプリ従来のシンセ音'
      }[k];
      b.addEventListener('click', function () { setSource(k, true); });
      srcBar.appendChild(b);
      ui.srcBtns[k] = b;
    });
    ui.srcStatus = el('span', 'tfx-srcstatus');
    srcBar.appendChild(ui.srcStatus);
    panel.appendChild(srcBar);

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
          b.addEventListener('click', function () {
            // a new mode starts from its own natural knob positions
            state.drive.type = ty;
            var d = DRIVE_TYPES[ty].defaults;
            state.drive.gain = d.gain; state.drive.tone = d.tone; state.drive.level = d.level;
            state.drive.on = true;
            changed();
          });
          seg.appendChild(b);
        });
        p.appendChild(seg);
        ui.driveSeg = seg;
      }
      if (pd.eq) {
        p.classList.add('tfx-eqpedal');
        p.appendChild(buildEq(pd.color));
      } else if (pd.knobs.length) {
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


  // ───────────────────────── graphic EQ panel ─────────────────────────
  function fmtHz(f) { return f >= 1000 ? (f / 1000) + 'k' : String(f); }
  function fmtDb(v) { v = Math.round(v * 10) / 10; return (v > 0 ? '+' : '') + v.toFixed(1); }

  // Magnitude (dB) of the EQ at frequency f, from the same peaking filters (RBJ cookbook).
  function eqResponse(f) {
    var fs = 48000, w = 2 * Math.PI * f / fs, cw = Math.cos(w), sw = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    var db = Number(state.eq.level) || 0;
    EQ_FREQS.forEach(function (f0, i) {
      var g = Number(state.eq['b' + i]) || 0;
      if (!g) return;
      var A = Math.pow(10, g / 40), w0 = 2 * Math.PI * f0 / fs, al = Math.sin(w0) / (2 * EQ_Q), k = -2 * Math.cos(w0);
      var b0 = 1 + al * A, b1 = k, b2 = 1 - al * A, a0 = 1 + al / A, a1 = k, a2 = 1 - al / A;
      var nr = b0 + b1 * cw + b2 * c2, ni = -(b1 * sw + b2 * s2), dr = a0 + a1 * cw + a2 * c2, di = -(a1 * sw + a2 * s2);
      db += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    });
    return db;
  }

  function buildEq(color) {
    var box = el('div', 'tfx-eq');
    var cv = document.createElement('canvas'); cv.className = 'tfx-eqcurve'; cv.width = 560; cv.height = 110;
    cv.setAttribute('aria-hidden', 'true');
    box.appendChild(cv);
    var row = el('div', 'tfx-eqsliders');
    ui.eqInputs = [];
    var add = function (key, label) {
      var col = el('label', 'tfx-eqband');
      var val = el('span', 'tfx-eqval');
      var inp = document.createElement('input');
      inp.type = 'range'; inp.min = '-12'; inp.max = '12'; inp.step = '0.5';
      inp.setAttribute('aria-label', label === 'Level' ? 'イコライザーの出力レベル' : label + 'Hz');
      inp.style.setProperty('--c', color);
      inp.addEventListener('input', function () {
        state.eq[key] = Number(inp.value);
        if (!state.eq.on) state.eq.on = true;
        changed();
      });
      inp.addEventListener('dblclick', function () { state.eq[key] = 0; changed(); });
      col.appendChild(val); col.appendChild(inp); col.appendChild(el('span', 'tfx-eqhz', label));
      if (key === 'level') col.classList.add('tfx-eqlevel');
      row.appendChild(col);
      ui.eqInputs.push({ key: key, inp: inp, val: val });
    };
    EQ_FREQS.forEach(function (f, i) { add('b' + i, fmtHz(f)); });
    add('level', 'Level');
    box.appendChild(row);
    var tools = el('div', 'tfx-eqtools');
    var flat = el('button', 'tfx-btn tfx-small', 'フラットに戻す'); flat.type = 'button';
    flat.addEventListener('click', function () {
      EQ_FREQS.forEach(function (f, i) { state.eq['b' + i] = 0; });
      state.eq.level = 0; changed();
    });
    tools.appendChild(flat);
    tools.appendChild(el('span', null, 'スライダー: ドラッグ / 矢印キーで 0.5dB ずつ・ダブルクリックで 0dB'));
    box.appendChild(tools);
    ui.eqCanvas = cv;
    return box;
  }

  function renderEq() {
    if (!ui.eqInputs) return;
    ui.eqInputs.forEach(function (o) {
      var v = Number(state.eq[o.key]) || 0;
      if (Number(o.inp.value) !== v) o.inp.value = String(v);
      o.val.textContent = fmtDb(v);
      o.inp.setAttribute('aria-valuetext', fmtDb(v) + 'dB');
    });
    var cv = ui.eqCanvas, g = cv.getContext && cv.getContext('2d');
    if (!g) return;
    var W = cv.width, H = cv.height, lo = Math.log10(40), hi = Math.log10(20000), range = 15;
    var xOf = function (f) { return (Math.log10(f) - lo) / (hi - lo) * W; };
    var yOf = function (db) { return H / 2 - db / range * (H / 2 - 6); };
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(0, 0, W, H);
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.08)';
    [100, 1000, 10000].forEach(function (f) { g.beginPath(); g.moveTo(xOf(f) + 0.5, 0); g.lineTo(xOf(f) + 0.5, H); g.stroke(); });
    [-12, -6, 6, 12].forEach(function (d) { g.beginPath(); g.moveTo(0, Math.round(yOf(d)) + 0.5); g.lineTo(W, Math.round(yOf(d)) + 0.5); g.stroke(); });
    g.strokeStyle = 'rgba(255,255,255,.22)';
    g.beginPath(); g.moveTo(0, H / 2 + 0.5); g.lineTo(W, H / 2 + 0.5); g.stroke();
    g.fillStyle = 'rgba(255,255,255,.4)'; g.font = '10px system-ui,sans-serif';
    g.fillText('100', xOf(100) + 3, H - 4); g.fillText('1k', xOf(1000) + 3, H - 4); g.fillText('10k', xOf(10000) + 3, H - 4);
    g.fillText('+12', 3, yOf(12) + 3); g.fillText('−12', 3, yOf(-12) + 3);
    g.beginPath();
    for (var x = 0; x <= W; x += 2) {
      var f = Math.pow(10, lo + (hi - lo) * x / W), y = yOf(clamp(eqResponse(f), -range, range));
      if (x === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.lineWidth = 2; g.strokeStyle = state.eq.on ? '#2dd4bf' : 'rgba(255,255,255,.35)';
    g.stroke();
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

  function setSource(k, announce) {
    if (SOURCES.indexOf(k) < 0) return;
    source = k;
    lsSet(SOURCE_KEY, source);
    if (SAMPLE_INSTR[k]) {
      var c = liveChain();
      if (c) loadSamples(k, c.ctx);
    }
    refresh();
    if (announce) toast('音源: ' + SOURCE_LABEL[k]);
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
    SOURCES.forEach(function (k) { ui.srcBtns[k].setAttribute('aria-pressed', String(k === source)); });
    var st = '';
    if (SAMPLE_INSTR[source]) {
      var bs = bank[source] && bank[source].status;
      st = bs === 'ready' ? '✓ サンプル読み込み済み (MusyngKite)'
        : bs === 'error' ? '⚠ 読み込めませんでした — 弦モデルで再生中'
        : bs === 'loading' ? '⏳ サンプルを読み込み中… (その間は弦モデル)'
        : '再生か試聴を押すと読み込みます';
    }
    ui.srcStatus.textContent = st;
    ui.power.lastChild.textContent = state.on ? 'エフェクト ON' : 'エフェクト OFF (原音)';
    ui.board.classList.toggle('tfx-bypassed', !state.on);
    PEDALS.forEach(function (pd) {
      if (pd.noSwitch) return;
      pd.el.classList.toggle('tfx-off', !state[pd.key].on);
      pd.fs.setAttribute('aria-pressed', String(!!state[pd.key].on));
    });
    if (ui.driveSeg) [].forEach.call(ui.driveSeg.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.type === state.drive.type)); });
    renderEq();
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
    get source() { return source; },
    setSource: function (v) { setSource(v, false); },
    sampleStatus: function (k) { return (bank[k || source] || {}).status || 'none'; },
    // tap(ctx => node): connects the final output to a node made on the live context (for tests)
    tap: function (make) { var c = liveChain(); if (!c) return null; var n = make(c.ctx); c.limiter.connect(n); return n; },
    stringReady: function () { var c = liveChain(); return !!(c && c.ctx._tcStringReady); },
    // RMS level of the output right now, in dBFS (for tests)
    level: function () {
      var c = liveChain(); if (!c) return -Infinity;
      var buf = new Float32Array(c.analyser.fftSize); c.analyser.getFloatTimeDomainData(buf);
      var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return 10 * Math.log10(sum / buf.length + 1e-12);
    }
  };
})();
