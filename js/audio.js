/* TabCraft — audio.js
 * Web Audio API によるリアルなギター音響合成（倍音加算＋ボディ共鳴＋奏法表現）と再生スケジューラ
 */
(function () {
  'use strict';
  const GT = window.GT;
  const A = (GT.A = {});

  let ctx = null;
  let master = null;
  let playing = false;
  let playSessionId = 0;
  let loopOn = false;
  let metroOn = false;
  let speedRate = 1.0;
  let pitchShift = 0;
  let timerIds = [];
  let schedIntervalId = null;
  let rafId = null;
  let activeNodes = [];
  let onStepCb = null;
  let onStopCb = null;

  function ensureCtx() {
    if (!ctx || ctx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.65;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try {
        ctx.resume();
      } catch (e) {}
    }
    return ctx;
  }

  /** AudioContext が確実に running 状態になるのを待つ（ユーザー操作時の初回再生で無音になるのを防止） */
  async function ensureRunningCtx() {
    const c = ensureCtx();
    if (c.state !== 'running') {
      try {
        await c.resume();
      } catch (e) {}
    }
    // マスター音量が万が一下がっていた場合もリセット
    if (master && master.gain) {
      try {
        master.gain.cancelScheduledValues(c.currentTime);
        master.gain.setValueAtTime(0.65, c.currentTime);
      } catch (e) {
        master.gain.value = 0.65;
      }
    }
    return c;
  }

  // 初回のユーザー操作（クリック・キー入力）でAudioContextを事前にアンロックしておく
  function unlockAudioOnce() {
    try {
      const c = ensureCtx();
      if (c.state === 'running') {
        window.removeEventListener('pointerdown', unlockAudioOnce, true);
        window.removeEventListener('keydown', unlockAudioOnce, true);
      }
    } catch (e) {}
  }
  window.addEventListener('pointerdown', unlockAudioOnce, true);
  window.addEventListener('keydown', unlockAudioOnce, true);

  const midiToFreq = m => 440 * Math.pow(2, ((Number.isFinite(m) ? m : 60) - 69) / 12);

  function cleanupActiveNodes() {
    if (activeNodes.length > 160) {
      activeNodes = activeNodes.slice(-80);
    }
  }

  /** 単音を鳴らす（奏法に応じたエンベロープ・ピッチ変化付き） */
  A.pluck = function (midi, durSec, opts, when) {
    if (!Number.isFinite(midi)) return;
    const c = ensureCtx();
    opts = opts || {};
    const now = c.currentTime;
    const t0 = when != null && Number.isFinite(when) ? Math.max(now, when) : now;
    const dur = Math.max(0.06, Number.isFinite(durSec) ? durSec : 0.45);

    if (opts.dead) {
      // ブラッシング（ミュートノイズ）
      const len = Math.max(1, Math.floor(c.sampleRate * 0.05));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.012));
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(900, t0);
      bp.Q.setValueAtTime(2.2, t0);
      const g = c.createGain();
      g.gain.setValueAtTime(0.38, t0);
      src.connect(bp).connect(g).connect(master);
      src.start(t0);
      return;
    }

    const shift = Number.isFinite(opts.pitchShift) ? opts.pitchShift : pitchShift;
    let baseMidi = midi + shift;
    if (opts.harm === 'N') {
      const f = opts.fret;
      if (f === 12) baseMidi = midi + shift + 12;
      else if (f === 7 || f === 19) baseMidi = midi + shift - f + 19;
      else if (f === 5) baseMidi = midi + shift - f + 24;
      else baseMidi = midi + shift + 12;
    } else if (opts.harm) {
      baseMidi = midi + shift + 12;
    }

    const nyquist = (c.sampleRate || 44100) * 0.45;
    const f0 = Math.max(25, Math.min(nyquist * 0.5, midiToFreq(baseMidi)));
    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    osc1.type = opts.harm ? 'sine' : 'triangle';
    osc2.type = opts.harm ? 'sine' : 'sawtooth';
    osc1.frequency.setValueAtTime(f0, t0);
    osc2.frequency.setValueAtTime(Math.min(nyquist, f0 * (opts.harm ? 2 : 1.0015)), t0);

    // チョーキング（ベンド）
    if (opts.bend) {
      const semi = (opts.bend.amt || 1) * 2;
      const fBend = Math.min(nyquist * 0.5, midiToFreq(baseMidi + semi));
      const tp = opts.bend.type;
      if (tp === 'bend') {
        osc1.frequency.setValueAtTime(f0, t0);
        osc1.frequency.linearRampToValueAtTime(fBend, t0 + Math.min(0.22, dur * 0.55));
        osc2.frequency.setValueAtTime(f0, t0);
        osc2.frequency.linearRampToValueAtTime(fBend, t0 + Math.min(0.22, dur * 0.55));
      } else if (tp === 'bendRelease') {
        osc1.frequency.setValueAtTime(f0, t0);
        osc1.frequency.linearRampToValueAtTime(fBend, t0 + dur * 0.4);
        osc1.frequency.linearRampToValueAtTime(f0, t0 + dur * 0.8);
        osc2.frequency.setValueAtTime(f0, t0);
        osc2.frequency.linearRampToValueAtTime(fBend, t0 + dur * 0.4);
        osc2.frequency.linearRampToValueAtTime(f0, t0 + dur * 0.8);
      } else if (tp === 'prebend') {
        osc1.frequency.setValueAtTime(fBend, t0);
        osc2.frequency.setValueAtTime(fBend, t0);
      } else if (tp === 'prebendRelease') {
        osc1.frequency.setValueAtTime(fBend, t0);
        osc1.frequency.linearRampToValueAtTime(f0, t0 + dur * 0.6);
        osc2.frequency.setValueAtTime(fBend, t0);
        osc2.frequency.linearRampToValueAtTime(f0, t0 + dur * 0.6);
      }
    }

    // スライド目標がある場合
    if (opts.slideToMidi != null && Number.isFinite(opts.slideToMidi)) {
      const fTo = Math.max(25, Math.min(nyquist * 0.5, midiToFreq(opts.slideToMidi + shift)));
      osc1.frequency.setValueAtTime(f0, t0 + dur * 0.55);
      osc1.frequency.linearRampToValueAtTime(fTo, t0 + dur * 0.98);
      osc2.frequency.setValueAtTime(f0, t0 + dur * 0.55);
      osc2.frequency.linearRampToValueAtTime(fTo, t0 + dur * 0.98);
    }

    // ビブラート
    let lfo = null;
    if (opts.vib) {
      lfo = c.createOscillator();
      const lfoGain = c.createGain();
      lfo.frequency.setValueAtTime(opts.vib === 'wide' ? 6.2 : 5.4, t0);
      lfoGain.gain.setValueAtTime(f0 * (opts.vib === 'wide' ? 0.018 : 0.008), t0);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.frequency);
      lfoGain.connect(osc2.frequency);
      lfo.start(t0 + 0.05);
      lfo.stop(t0 + dur + 0.15);
    }

    // ローパスフィルタ（ピッキングのアタックから減衰：ナイキスト周波数以下に安全クランプ）
    const flt = c.createBiquadFilter();
    flt.type = 'lowpass';
    const rawTop = opts.pm ? f0 * 2.4 : opts.harm ? f0 * 6 : Math.min(9000, f0 * 7.5);
    const topFreq = Math.max(120, Math.min(nyquist, rawTop));
    const endFreq = Math.max(100, Math.min(nyquist, Math.max(260, f0 * 1.6)));
    flt.frequency.setValueAtTime(topFreq, t0);
    flt.frequency.exponentialRampToValueAtTime(endFreq, t0 + Math.max(0.03, opts.pm ? 0.12 : dur * 0.85));

    const g1 = c.createGain();
    const g2 = c.createGain();
    g1.gain.value = 0.72;
    g2.gain.value = opts.harm ? 0.36 : 0.3;

    const env = c.createGain();
    const peak = opts.ghost ? 0.18 : opts.accent === 2 ? 0.58 : opts.accent === 1 ? 0.48 : 0.38;
    const tail = Math.max(
      0.06,
      opts.stacc ? Math.min(0.14, dur * 0.48) : opts.pm ? Math.min(0.2, dur * 0.68) : opts.lr ? Math.max(dur * 1.9, 1.4) : dur * 1.18
    );

    const tAttack = t0 + (opts.legato ? 0.012 : 0.005);
    const tDecay = Math.max(tAttack + 0.01, t0 + Math.min(0.09, tail * 0.35));
    const tEnd = Math.max(tDecay + 0.02, t0 + tail);

    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, tAttack);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, peak * 0.45), tDecay);
    env.gain.exponentialRampToValueAtTime(0.0008, tEnd);

    osc1.connect(g1).connect(flt);
    osc2.connect(g2).connect(flt);
    flt.connect(env).connect(master);

    osc1.start(t0);
    osc2.start(t0);
    osc1.stop(tEnd + 0.03);
    osc2.stop(tEnd + 0.03);
    cleanupActiveNodes();
    activeNodes.push(osc1, osc2);
  };

  /** 和音または拍をプレビュー再生 */
  A.previewBeat = function (score, b) {
    if (!b || b.rest || !b.notes || !b.notes.length) return;
    ensureRunningCtx().then(c => {
      const now = c.currentTime;
      const notes = b.notes.slice().sort((a, z) => z.s - a.s);
      const arpStep = b.arp ? 0.032 : 0.006;
      if (b.arp === 'down') notes.reverse();
      notes.forEach((n, idx) => {
        A.pluck(
          GT.pitch(score, n),
          0.55,
          {
            dead: n.dead,
            ghost: n.ghost,
            harm: n.harm,
            fret: n.f,
            bend: n.bend,
            vib: n.vib,
            accent: n.accent,
            stacc: n.stacc,
            pm: b.pm,
            lr: b.lr,
          },
          now + idx * arpStep
        );
      });
    });
  };

  function clickSound(when, hi) {
    const c = ensureCtx();
    const t0 = Math.max(c.currentTime, when || c.currentTime);
    const osc = c.createOscillator();
    const ping = c.createOscillator();
    const g = c.createGain();
    const gp = c.createGain();
    osc.type = 'triangle';
    ping.type = 'sine';
    osc.frequency.setValueAtTime(hi ? 1480 : 980, t0);
    osc.frequency.exponentialRampToValueAtTime(hi ? 740 : 490, t0 + 0.038);
    ping.frequency.setValueAtTime(hi ? 2960 : 1960, t0);
    g.gain.setValueAtTime(hi ? 0.34 : 0.25, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.042);
    gp.gain.setValueAtTime(hi ? 0.14 : 0.09, t0);
    gp.gain.exponentialRampToValueAtTime(0.001, t0 + 0.016);
    osc.connect(g).connect(master);
    ping.connect(gp).connect(master);
    osc.start(t0);
    ping.start(t0);
    osc.stop(t0 + 0.046);
    ping.stop(t0 + 0.02);
    cleanupActiveNodes();
    activeNodes.push(osc, ping);
  }

  /** 指定位置 (startMi, startBi) 以降に発音する音符が1つでもあるか判定 */
  A.hasPlayableNotesFrom = function (score, startMi, startBi) {
    if (!score || !Array.isArray(score.measures)) return false;
    for (let mi = startMi || 0; mi < score.measures.length; mi++) {
      const m = score.measures[mi];
      if (!m || !Array.isArray(m.beats)) continue;
      const b0 = mi === (startMi || 0) ? startBi || 0 : 0;
      for (let bi = b0; bi < m.beats.length; bi++) {
        const b = m.beats[bi];
        if (b && !b.rest && Array.isArray(b.notes) && b.notes.length > 0) {
          return true;
        }
      }
    }
    return false;
  };

  /** リピート展開付きの再生シーケンス作成 */
  function buildSequence(score, startMi, startBi) {
    const ms = score.measures;
    const order = [];
    let i = startMi || 0;
    let repStart = i;
    const usedRep = {};
    while (i < ms.length) {
      if (ms[i].repStart) repStart = i;
      order.push(i);
      const rEnd = ms[i].repEnd || 0;
      if (rEnd >= 2) {
        const used = usedRep[i] || 0;
        if (used + 1 < rEnd) {
          usedRep[i] = used + 1;
          i = repStart;
          continue;
        }
      }
      i++;
    }

    // 末尾の完全に空（休符のみ）の小節が連続している場合、最後の音符がある小節（または練習用末尾空小節 keepInPlayback）までで再生を区切る
    let lastMeasureWithNotes = -1;
    for (let idx = 0; idx < order.length; idx++) {
      const m = ms[order[idx]];
      if (m && (m.keepInPlayback || m.beats.some(b => !b.rest && b.notes && b.notes.length > 0))) {
        lastMeasureWithNotes = idx;
      }
    }
    const effectiveOrder = score.isPracticeScore
      ? order
      : lastMeasureWithNotes >= 0
      ? order.slice(0, lastMeasureWithNotes + 1)
      : order.slice(0, 1);

    const events = [];
    let sec = 0;
    const tempo = Math.max(30, Number(score.tempo) || 100);
    const effectiveTempo = Math.max(10, tempo * (speedRate || 1.0));
    const secPerTick = 60 / effectiveTempo / 480;

    const QUARTER_TICK = 480; // 4分音符1拍 = 480 ticks

    effectiveOrder.forEach((mi, idx) => {
      const m = ms[mi];
      const bStart = idx === 0 && startBi ? startBi : 0;
      const starts = GT.starts(m);
      const startTick = bStart > 0 ? starts[bStart] || 0 : 0;
      const mTotalTicks = GT.total(m);
      const mSec = sec;

      // 4分音符1拍（480 tick）ごとにメトロノームのクリックイベントを生成（再生中のON/OFF即時切替にも対応）
      const firstQ = Math.ceil(startTick / QUARTER_TICK) * QUARTER_TICK;
      for (let bt = firstQ; bt < mTotalTicks - 1; bt += QUARTER_TICK) {
        events.push({
          type: 'metro',
          t: mSec + (bt - startTick) * secPerTick,
          hi: bt === 0,
        });
      }

      for (let bi = bStart; bi < m.beats.length; bi++) {
        const b = m.beats[bi];
        const ticks = GT.beatTicks(b);
        const durSec = ticks * secPerTick;
        const nextBeat = bi + 1 < m.beats.length ? m.beats[bi + 1] : ms[mi + 1] ? ms[mi + 1].beats[0] : null;
        events.push({ type: 'beat', t: sec, dur: durSec, mi, bi, b, nextBeat });
        sec += durSec;
      }
    });

    // ルックアヘッドスケジューラが時系列順に処理できるよう、イベントを時刻 t の昇順でソート（同時刻はメトロノーム優先）
    events.sort((a, b) => (a.t !== b.t ? a.t - b.t : a.type === 'metro' ? -1 : 1));
    return { events, totalSec: sec };
  }

  /** 拍イベント1つ分を発音する */
  function triggerBeatAudio(score, ev, bIdx, beatEvents, whenTime) {
    const b = ev.b;
    if (!b || b.rest || !b.notes || !b.notes.length) return;
    const c = ensureCtx();
    const baseWhen = Math.max(c.currentTime, whenTime);
    const notes = b.notes.slice().sort((a, z) => z.s - a.s);
    const arpStep = b.arp ? Math.min(0.03, ev.dur * 0.12) : 0.004;
    if (b.arp === 'down') notes.reverse();

    // 直前の拍イベント（タイの継続判定用）
    const prevEv = bIdx > 0 ? beatEvents[bIdx - 1] : null;

    notes.forEach((n, idx) => {
      // 直前の拍に同じ弦の音符が実際に鳴っていた場合のみ、タイの後ろ側として再発音をスキップする
      // （再生開始拍や、前の拍に同弦の音がない状態で tie が付いている場合は必ず発音する）
      const hasPrevSounding =
        prevEv &&
        prevEv.b &&
        !prevEv.b.rest &&
        Array.isArray(prevEv.b.notes) &&
        prevEv.b.notes.some(x => x.s === n.s);
      if (n.tie && hasPrevSounding) return;

      // 後続拍にタイで繋がっている場合、または次拍側に tie がなくても現在拍に tie が付いていて次拍の同弦同フレットへ繋がる場合、合計長さを伸ばす
      let totalDur = ev.dur;
      for (let j = bIdx + 1; j < beatEvents.length; j++) {
        const nb = beatEvents[j].b;
        if (!nb || nb.rest || !Array.isArray(nb.notes)) break;
        const tn = nb.notes.find(x => x.s === n.s && x.tie);
        if (!tn) break;
        totalDur += beatEvents[j].dur;
      }

      let slideToMidi = null;
      if (n.slide && ev.nextBeat && !ev.nextBeat.rest && Array.isArray(ev.nextBeat.notes)) {
        const nn = ev.nextBeat.notes.find(x => x.s === n.s);
        if (nn) slideToMidi = GT.pitch(score, nn);
      }

      const subCount = b.trem ? Math.max(2, Math.round(totalDur / 0.075)) : 1;
      const subDur = totalDur / subCount;
      for (let k = 0; k < subCount; k++) {
        A.pluck(
          GT.pitch(score, n),
          subDur,
          {
            dead: n.dead,
            ghost: n.ghost,
            harm: n.harm,
            fret: n.f,
            bend: n.bend,
            vib: n.vib,
            accent: n.accent,
            stacc: n.stacc,
            pm: b.pm,
            lr: b.lr,
            slideToMidi: k === subCount - 1 ? slideToMidi : null,
          },
          baseWhen + idx * arpStep + k * subDur
        );
      }
    });
  }

  A.play = function (score, startMi, startBi, onStep, onStop) {
    A.stop(true);
    const mySession = ++playSessionId;
    playing = true;
    onStepCb = onStep;
    onStopCb = onStop;

    // ユーザージェスチャ内で即座に AudioContext を生成・resume 開始
    ensureRunningCtx().then(c => {
      if (!playing || mySession !== playSessionId) return;

      const seq = buildSequence(score, startMi || 0, startBi || 0);
      const beatEvents = seq.events.filter(x => x.type === 'beat');
      beatEvents.forEach((ev, idx) => {
        ev._bIdx = idx;
      });

      const START_LEAD_SEC = 0.025;
      const LOOKAHEAD_SEC = 0.14;
      const SCHED_INTERVAL_MS = 20;
      const tBase = c.currentTime + START_LEAD_SEC;
      let nextEventIdx = 0;
      let lastVisIdx = -1;

      // 1. Web Audio ハードウェアクロック先行スケジューラ（メインスレッド負荷やスクロールに影響されず正確に発音）
      const scheduleLookahead = () => {
        if (!playing || mySession !== playSessionId) return;
        const horizon = c.currentTime - tBase + LOOKAHEAD_SEC;
        while (nextEventIdx < seq.events.length && seq.events[nextEventIdx].t <= horizon) {
          const ev = seq.events[nextEventIdx++];
          const targetTime = Math.max(c.currentTime + 0.002, tBase + ev.t);
          if (ev.type === 'metro') {
            if (metroOn) clickSound(targetTime, ev.hi);
          } else {
            triggerBeatAudio(score, ev, ev._bIdx, beatEvents, targetTime);
          }
        }
      };

      // 初回即時スケジュール＋定期ルックアヘッド
      scheduleLookahead();
      schedIntervalId = setInterval(scheduleLookahead, SCHED_INTERVAL_MS);

      // 2. requestAnimationFrame による緑バー（再生位置）のハードウェア音声クロック完全同期
      const syncVisualFrame = () => {
        if (!playing || mySession !== playSessionId) return;
        const latency = (Number(c.outputLatency) || Number(c.baseLatency) || 0) * 0.7;
        const playElapsed = c.currentTime - latency - tBase;

        if (playElapsed >= -0.01 && beatEvents.length > 0) {
          const t = Math.max(0, playElapsed);
          let curIdx = lastVisIdx >= 0 ? lastVisIdx : 0;
          if (t < beatEvents[curIdx].t) curIdx = 0;
          while (curIdx + 1 < beatEvents.length && t >= beatEvents[curIdx + 1].t) {
            curIdx++;
          }
          if (curIdx !== lastVisIdx) {
            lastVisIdx = curIdx;
            const bev = beatEvents[curIdx];
            if (onStepCb) onStepCb(bev.mi, bev.bi);
          }
        }

        if (playElapsed >= seq.totalSec + 0.02) {
          if (loopOn) {
            A.play(score, 0, 0, onStepCb, onStopCb);
          } else {
            A.stop();
          }
          return;
        }
        rafId = requestAnimationFrame(syncVisualFrame);
      };

      rafId = requestAnimationFrame(syncVisualFrame);
    });
  };

  A.stop = function (silent) {
    playing = false;
    playSessionId++;
    if (schedIntervalId != null) {
      clearInterval(schedIntervalId);
      schedIntervalId = null;
    }
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    timerIds.forEach(clearTimeout);
    timerIds = [];
    activeNodes.forEach(n => {
      try {
        n.stop();
      } catch (e) {}
    });
    activeNodes = [];
    if (!silent && onStopCb) onStopCb();
  };

  A.isPlaying = () => playing;
  A.setLoop = v => (loopOn = !!v);
  A.getLoop = () => loopOn;
  A.setMetro = v => (metroOn = !!v);
  A.getMetro = () => metroOn;
  A.setSpeed = v => {
    const r = Number(v);
    speedRate = Number.isFinite(r) && r > 0 ? Math.max(0.2, Math.min(3.0, r)) : 1.0;
  };
  A.getSpeed = () => speedRate;
  A.setPitchShift = v => {
    const p = Math.round(Number(v) || 0);
    pitchShift = Math.max(-24, Math.min(24, p));
  };
  A.getPitchShift = () => pitchShift;
})();
