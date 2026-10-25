/* TabCraft — model.js
 * データモデルと「小節内で完結する」編集操作。
 * 方針: どんな修正も他の小節へ波及させない。休符は自動管理（結合・分割）する。
 */
(function () {
  'use strict';
  const GT = (window.GT = window.GT || {});

  let seq = 1;
  GT.uid = () => 'b' + (seq++).toString(36) + Math.random().toString(36).slice(2, 7);

  GT.WHOLE = 1920; // 全音符のtick数 (4分音符 = 480)
  GT.MAX_FRET = 24;
  GT.DUR_VALUES = [1, 2, 4, 8, 16, 32];
  GT.DUR_NAMES = { 1: '全音符', 2: '2分音符', 4: '4分音符', 8: '8分音符', 16: '16分音符', 32: '32分音符' };
  GT.durName = (v, dots) => (dots ? '付点' : '') + (GT.DUR_NAMES[v] || '');

  GT.TUNINGS = [
    { id: 'standard', name: 'レギュラー (E A D G B E)', notes: [64, 59, 55, 50, 45, 40] },
    { id: 'halfdown', name: '半音下げ (E♭)', notes: [63, 58, 54, 49, 44, 39] },
    { id: 'wholedown', name: '全音下げ (D)', notes: [62, 57, 53, 48, 43, 38] },
    { id: 'dropd', name: 'ドロップD (D A D G B E)', notes: [64, 59, 55, 50, 45, 38] },
    { id: 'dropc', name: 'ドロップC (C G C F A D)', notes: [62, 57, 53, 48, 43, 36] },
    { id: 'openg', name: 'オープンG (D G D G B D)', notes: [62, 59, 55, 50, 43, 38] },
    { id: 'opend', name: 'オープンD (D A D F# A D)', notes: [62, 57, 54, 50, 45, 38] },
    { id: 'opene', name: 'オープンE (E B E G# B E)', notes: [64, 59, 56, 52, 47, 40] },
    { id: 'dadgad', name: 'DADGAD', notes: [62, 57, 55, 50, 45, 38] },
    { id: 'seven', name: '7弦 (B E A D G B E)', notes: [64, 59, 55, 50, 45, 40, 35] },
  ];
  const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  GT.midiName = m => NN[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  GT.pcName = m => NN[((m % 12) + 12) % 12];

  /* ---------- 長さ ---------- */
  GT.durTicks = (value, dots, tuplet) => {
    if (tuplet && typeof tuplet === 'object' && typeof tuplet.ticks === 'number' && tuplet.ticks > 0) {
      return Math.round(tuplet.ticks);
    }
    let t = GT.WHOLE / value;
    if (dots) t *= 1.5;
    if (tuplet) {
      const n = typeof tuplet === 'object' && tuplet.n ? tuplet.n : 3;
      const m = typeof tuplet === 'object' && tuplet.m ? tuplet.m : n === 2 ? 3 : 2;
      t = (t * m) / n;
    }
    return Math.round(t);
  };
  GT.tupletLabel = tuplet => {
    if (!tuplet) return '';
    const n = tuplet.n || 3;
    if (tuplet.beats && tuplet.beats !== 1) return `${tuplet.beats}拍${n}連符`;
    return `${n}連符`;
  };
  GT.beatTicks = b => (b.ticks != null ? b.ticks : GT.durTicks(b.value, b.dots, b.tuplet));
  GT.cap = m => (m.ts.n * GT.WHOLE) / m.ts.d;
  GT.total = m => m.beats.reduce((a, b) => a + GT.beatTicks(b), 0);
  GT.isOverflow = m => GT.total(m) > GT.cap(m);
  GT.starts = m => {
    const out = [];
    let p = 0;
    for (const b of m.beats) { out.push(p); p += GT.beatTicks(b); }
    return out;
  };
  GT.beatAt = (m, tick) => {
    let p = 0;
    for (let i = 0; i < m.beats.length; i++) {
      const t = GT.beatTicks(m.beats[i]);
      if (tick >= p && tick < p + t) return i;
      p += t;
    }
    return -1;
  };

  /* ---------- 生成 ---------- */
  GT.newBeat = o => Object.assign({ id: GT.uid(), value: 4, dots: 0, tuplet: null, rest: true, notes: [] }, o || {});
  GT.newRest = ticks => GT.newBeat({ ticks });
  GT.newMeasure = ts => {
    const m = { id: GT.uid(), ts: { n: ts.n, d: ts.d }, beats: [], repStart: false, repEnd: 0, section: '', memo: '' };
    GT.normalize(m);
    return m;
  };
  GT.newScore = () => {
    const s = {
      version: 1, title: '無題のスコア', composer: '', tempo: 100,
      tuning: GT.TUNINGS[0].notes.slice(), tuningId: 'standard', capo: 0, key: 0, pitchShift: 0, memo: '',
      practiceClips: [], measures: [],
    };
    for (let i = 0; i < 8; i++) s.measures.push(GT.newMeasure({ n: 4, d: 4 }));
    return s;
  };
  GT.clone = o => JSON.parse(JSON.stringify(o));
  GT.pitch = (score, n) => score.tuning[n.s - 1] + (score.capo || 0) + n.f;

  /* ---------- 休符の自動管理 ----------
   * 小節頭からの位置に揃えて、できるだけ大きな休符に分解する。 */
  const RV = [[1920, 1], [960, 2], [480, 4], [240, 8], [120, 16], [60, 32]];
  function restsFor(s, e) {
    const out = [];
    let p = s;
    while (p < e) {
      let done = false;
      for (const [t, v] of RV) {
        if (p % t === 0 && p + t <= e) { out.push(GT.newBeat({ value: v })); p += t; done = true; break; }
      }
      if (!done) { out.push(GT.newRest(e - p)); break; }
    }
    return out;
  }

  /** 小節を正規化: 連続する休符を結合し直し、不足分は休符で埋め、
   *  拍数超過時は末尾の休符を削る（音符やコード名・テキスト付きの休符位置は決して削らない）。 */
  GT.normalize = function (m) {
    const cap = GT.cap(m);
    const out = [];
    let pos = 0, rs = -1, carry = null;
    const flush = end => {
      if (rs >= 0 && end > rs) {
        const rests = restsFor(rs, end);
        if (carry && rests.length) {
          if (carry.chord) rests[0].chord = carry.chord;
          if (carry.text) rests[0].text = carry.text;
        }
        out.push(...rests);
      }
      rs = -1; carry = null;
    };
    for (const b of m.beats) {
      const t = GT.beatTicks(b);
      if (b.rest && !b.tuplet) {
        if (rs < 0) {
          rs = pos;
          carry = b.chord || b.text ? { chord: b.chord, text: b.text } : null;
        } else if (b.chord || b.text) {
          // 途中の休符にコードネームやテキストがある場合は、そこで休符を区切って位置を保持する
          flush(pos);
          rs = pos;
          carry = { chord: b.chord, text: b.text };
        }
      } else {
        flush(pos);
        if (b.rest) b.notes = [];
        else { b.notes.sort((x, y) => x.s - y.s); delete b.ticks; delete b.full; }
        out.push(b);
      }
      pos += t;
    }
    if (rs < 0) rs = pos;
    flush(Math.max(cap, rs));
    const hasMidAnnotation = out.slice(1).some(b => b.chord || b.text);
    if (out.every(b => b.rest && !b.tuplet) && !hasMidAnnotation) {
      const r = GT.newBeat({ value: 1, full: true, ticks: cap });
      const c = out.find(b => b.chord || b.text);
      if (c) { if (c.chord) r.chord = c.chord; if (c.text) r.text = c.text; }
      m.beats = [r];
    } else m.beats = out;
    return m;
  };

  /** 指定した tick 位置（休符の途中でも可）にコードネームを設定・解除する */
  GT.setChordAtTick = function (m, tick, chordName) {
    const val = (chordName || '').trim();
    const starts = GT.starts(m);
    let bi = GT.beatAt(m, tick);
    if (bi < 0) bi = m.beats.length - 1;
    const b = m.beats[bi];
    const bStart = starts[bi] || 0;
    const bTicks = GT.beatTicks(b);

    if (!b.rest || tick <= bStart || b.tuplet) {
      if (val) b.chord = val;
      else delete b.chord;
      GT.normalize(m);
      return;
    }
    // 休符の途中 (tick > bStart) がクリックされた場合：休符を分割して指定tickにコードを配置
    if (!val) {
      GT.normalize(m);
      return;
    }
    const firstLen = tick - bStart;
    const secondLen = Math.max(60, bStart + bTicks - tick);
    const firstPart = GT.newRest(firstLen);
    if (b.chord) firstPart.chord = b.chord;
    if (b.text) firstPart.text = b.text;
    const secondPart = GT.newRest(secondLen);
    secondPart.chord = val;
    m.beats.splice(bi, 1, firstPart, secondPart);
    GT.normalize(m);
  };

  /** 指定tickから始まる連続休符の終端tick */
  GT.restRunEnd = (m, bi) => {
    const st = GT.starts(m);
    let e = st[bi];
    for (let j = bi; j < m.beats.length; j++) {
      const b = m.beats[j];
      if (!b.rest || b.tuplet) break;
      e = st[j] + GT.beatTicks(b);
    }
    return e;
  };

  /** avail tick以内に収まる最大の音価（要求以下） */
  GT.fitDuration = (avail, value, dots) => {
    const want = GT.durTicks(value, dots);
    const c = [];
    for (const v of GT.DUR_VALUES) { if (v < 32) c.push([v, 1]); c.push([v, 0]); }
    c.sort((a, b) => GT.durTicks(b[0], b[1]) - GT.durTicks(a[0], a[1]));
    for (const [v, d] of c) {
      const t = GT.durTicks(v, d);
      if (t <= avail && t <= want) return { value: v, dots: d };
    }
    return null;
  };

  /** 区間 [tick, tick+長さ) を beats で上書き（その小節内だけ） */
  GT.writeBeatsAt = function (m, tick, arr) {
    const d = arr.reduce((a, b) => a + GT.beatTicks(b), 0), end = tick + d;
    const out = [];
    let p = 0, placed = false;
    for (const b of m.beats) {
      const t = GT.beatTicks(b), s = p, e = p + t;
      p = e;
      if (e <= tick) { out.push(b); continue; }
      if (s >= end) { if (!placed) { out.push(...arr); placed = true; } out.push(b); continue; }
      if (s < tick) out.push(GT.newRest(tick - s));
      if (!placed) { out.push(...arr); placed = true; }
      if (e > end) out.push(GT.newRest(e - end));
    }
    if (!placed) { if (p < tick) out.push(GT.newRest(tick - p)); out.push(...arr); }
    m.beats = out;
    GT.normalize(m);
  };

  const NOTE_DURS = [
    { value: 1, dots: 0, ticks: 1920 },
    { value: 2, dots: 1, ticks: 1440 },
    { value: 2, dots: 0, ticks: 960 },
    { value: 4, dots: 1, ticks: 720 },
    { value: 4, dots: 0, ticks: 480 },
    { value: 8, dots: 1, ticks: 360 },
    { value: 8, dots: 0, ticks: 240 },
    { value: 16, dots: 1, ticks: 180 },
    { value: 16, dots: 0, ticks: 120 },
    { value: 32, dots: 1, ticks: 90 },
    { value: 32, dots: 0, ticks: 60 },
  ];

  /** 任意のtick長を標準音符（全〜32分・付点含む）の配列に分解 */
  GT.ticksToDurations = function (ticks) {
    const out = [];
    let rem = Math.max(0, Math.round(ticks));
    while (rem >= 60) {
      const found = NOTE_DURS.find(d => d.ticks <= rem) || NOTE_DURS[NOTE_DURS.length - 1];
      out.push({ value: found.value, dots: found.dots, ticks: found.ticks });
      rem -= found.ticks;
    }
    if (!out.length && ticks > 0) out.push({ value: 32, dots: 0, ticks: 60 });
    return out;
  };

  /** その拍のすべての音にタイを設定/解除 */
  GT.setAllNotesTie = function (b, tieVal) {
    if (!b || b.rest || !Array.isArray(b.notes)) return;
    b.notes.forEach(n => {
      if (tieVal) n.tie = true;
      else delete n.tie;
    });
  };

  /** 元拍 srcBeat の全音に tie: true を付けた継続拍を生成 */
  GT.makeTiedBeat = function (srcBeat, durSpec) {
    const notes = (srcBeat.notes || []).map(n => {
      const cn = GT.clone(n);
      cn.tie = true;
      delete cn.hp;
      delete cn.slide;
      delete cn.slideIn;
      delete cn.bend;
      return cn;
    });
    return GT.newBeat({
      value: durSpec.value,
      dots: durSpec.dots || 0,
      rest: false,
      notes,
      pm: srcBeat.pm,
      lr: srcBeat.lr,
      autoTied: true,
    });
  };

  /** 拍 (mi, bi) の直後にタイで繋がっている拍があれば、その拍の全音も最新の和音構成＋tie:trueに同期する */
  GT.syncTiedChain = function (score, mi, bi) {
    const ms = score.measures;
    const m = ms[mi];
    if (!m || !m.beats[bi] || m.beats[bi].rest) return;
    const srcNotes = m.beats[bi].notes || [];

    let curMi = mi, curBi = bi + 1;
    while (curMi < ms.length) {
      const cm = ms[curMi];
      if (curBi >= cm.beats.length) {
        curMi++;
        curBi = 0;
        continue;
      }
      const nb = cm.beats[curBi];
      if (!nb || nb.rest || !nb.notes || !nb.notes.length) break;
      const isTiedBeat = nb.autoTied || nb.notes.every(x => !!x.tie);
      if (!isTiedBeat) break;

      nb.notes = srcNotes.map(n => {
        const cn = GT.clone(n);
        cn.tie = true;
        delete cn.hp;
        delete cn.slide;
        delete cn.slideIn;
        delete cn.bend;
        return cn;
      });
      nb.notes.sort((a, c) => a.s - c.s);
      curBi++;
    }
  };

  /** 拍 (mi, bi) の直後にある自動生成タイ拍 (autoTied) を一旦休符に戻す（音価再変更時の重複防止） */
  GT.clearAutoTiedAfter = function (score, mi, bi) {
    const ms = score.measures;
    let curMi = mi, curBi = bi + 1;
    const touched = new Set();
    while (curMi < ms.length) {
      const cm = ms[curMi];
      if (curBi >= cm.beats.length) {
        curMi++;
        curBi = 0;
        continue;
      }
      const nb = cm.beats[curBi];
      if (!nb || nb.rest || !nb.autoTied) break;
      nb.rest = true;
      nb.notes = [];
      delete nb.autoTied;
      touched.add(curMi);
      curBi++;
    }
    touched.forEach(idx => GT.normalize(ms[idx]));
  };

  /**
   * 小節末で音価が超過したとき（例: 残り8分音符スペースで4分音符を入力・設定したとき）、
   * 現在の小節に入る分＋次小節頭へ全音タイ付きの拍として自動で繋いで書き込む。
   */
  GT.writeBeatWithOverflowTie = function (score, mi, tick, baseBeat, wantTicks) {
    const ms = score.measures;
    const m = ms[mi];
    const cap = GT.cap(m);
    const remInMeasure = cap - tick;

    if (wantTicks <= remInMeasure) {
      const durs = GT.ticksToDurations(wantTicks);
      const arr = durs.map((d, idx) => {
        if (idx === 0) {
          const b0 = GT.clone(baseBeat);
          b0.id = GT.uid();
          b0.value = d.value;
          b0.dots = d.dots;
          delete b0.ticks;
          delete b0.full;
          return b0;
        }
        return GT.makeTiedBeat(baseBeat, d);
      });
      GT.writeBeatsAt(m, tick, arr);
      return { overflowed: false, inMeasureTicks: wantTicks, overTicks: 0 };
    }

    // 1. 現在の小節の残りスペース (remInMeasure) 分を配置
    const inDurs = GT.ticksToDurations(remInMeasure);
    const inArr = inDurs.map((d, idx) => {
      if (idx === 0) {
        const b0 = GT.clone(baseBeat);
        b0.id = GT.uid();
        b0.value = d.value;
        b0.dots = d.dots;
        delete b0.ticks;
        delete b0.full;
        return b0;
      }
      return GT.makeTiedBeat(baseBeat, d);
    });
    GT.writeBeatsAt(m, tick, inArr);

    // 2. 超過分 (overTicks) を次小節以降へ全音タイ付きで繋ぐ
    let overRem = wantTicks - remInMeasure;
    let nextMi = mi + 1;
    while (overRem > 0) {
      if (nextMi >= ms.length) {
        ms.push(GT.newMeasure(m.ts));
      }
      const nm = ms[nextMi];
      // 次小節の先頭に以前のautoTied拍があれば先にクリア
      if (nm.beats[0] && !nm.beats[0].rest && nm.beats[0].autoTied) {
        GT.clearAutoTiedAfter(score, nextMi, -1);
      }
      const nCap = GT.cap(nm);
      const take = Math.min(overRem, nCap);
      const overDurs = GT.ticksToDurations(take);
      const tiedBeats = overDurs.map(d => GT.makeTiedBeat(baseBeat, d));
      GT.writeBeatsAt(nm, 0, tiedBeats);
      overRem -= take;
      nextMi++;
    }

    return { overflowed: true, inMeasureTicks: remInMeasure, overTicks: wantTicks - remInMeasure };
  };

  GT.setNote = (b, s, f) => {
    const beatAllTied = !b.rest && b.notes.length > 0 && b.notes.every(x => !!x.tie);
    b.rest = false;
    delete b.ticks; delete b.full;
    let n = b.notes.find(x => x.s === s);
    if (n) { n.f = f; delete n.dead; }
    else { n = { s, f }; b.notes.push(n); }
    if (beatAllTied || b.autoTied) n.tie = true;
    b.notes.sort((a, c) => a.s - c.s);
    return n;
  };

  /** 音価変更（小節末で超過した場合は次小節へ全音タイで自動接続） */
  GT.setBeatDurationWithTie = function (score, mi, bi, value, dots) {
    const ms = score.measures;
    const m = ms[mi];
    const b = m.beats[bi];
    if (!b) return { overflowed: false };

    // もし以前この拍から自動生成されたタイ拍が直後にあれば先にクリアして再計算する
    GT.clearAutoTiedAfter(score, mi, bi);

    const starts = GT.starts(m);
    const startTick = starts[bi] != null ? starts[bi] : 0;
    const cap = GT.cap(m);
    const wantTicks = GT.durTicks(value, dots, b.tuplet);

    // この拍以降がすべて休符（または拍末）で、かつ小節容量を超える場合はタイで次小節へ繋ぐ
    const allRestAfter = m.beats.slice(bi + 1).every(x => x.rest && !x.tuplet);
    if (!b.rest && !b.tuplet && allRestAfter && startTick + wantTicks > cap) {
      return GT.writeBeatWithOverflowTie(score, mi, startTick, b, wantTicks);
    }

    // 小節内に別の音符が後ろにある場合、まず後ろの休符を消費し、それでも小節を超える場合は拍末でタイ分割
    const old = GT.beatTicks(b);
    b.value = value; b.dots = dots;
    delete b.ticks; delete b.full;
    const nw = GT.beatTicks(b);
    if (nw < old) {
      m.beats.splice(bi + 1, 0, GT.newRest(old - nw));
      GT.normalize(m);
      return { overflowed: false };
    }
    if (nw > old) {
      let need = nw - old, j = bi + 1;
      while (need > 0 && j < m.beats.length) {
        const nb = m.beats[j];
        if (!nb.rest || nb.tuplet) break;
        const t = GT.beatTicks(nb);
        if (t <= need) { m.beats.splice(j, 1); need -= t; }
        else { m.beats[j] = GT.newRest(t - need); need = 0; }
      }
      // もし後ろの休符をすべて消費しても need > 0 なら、この拍自体を縮めて超過分を直後（または次小節）へタイで繋ぐ
      if (need > 0 && !b.rest && !b.tuplet) {
        const fitTicks = nw - need;
        const overTicks = need;
        const fitDurs = GT.ticksToDurations(fitTicks);
        const overDurs = GT.ticksToDurations(overTicks);
        const fitBeats = fitDurs.map((d, idx) => {
          if (idx === 0) {
            const b0 = GT.clone(b);
            b0.id = GT.uid();
            b0.value = d.value;
            b0.dots = d.dots;
            return b0;
          }
          return GT.makeTiedBeat(b, d);
        });
        m.beats.splice(bi, 1, ...fitBeats);
        GT.normalize(m);
        // もし bi が小節末尾だった場合は次小節の先頭へタイで繋ぐ
        if (bi + fitBeats.length >= m.beats.length) {
          const nextMi = mi + 1;
          if (nextMi >= ms.length) ms.push(GT.newMeasure(m.ts));
          const nm = ms[nextMi];
          const tiedBeats = overDurs.map(d => GT.makeTiedBeat(b, d));
          GT.writeBeatsAt(nm, 0, tiedBeats);
          return { overflowed: true, inMeasureTicks: fitTicks, overTicks };
        }
      }
    }
    GT.normalize(m);
    return { overflowed: false };
  };

  /** 単一小節指定の互換API */
  GT.setBeatDuration = function (m, bi, value, dots) {
    return GT.setBeatDurationWithTie({ measures: [m] }, 0, bi, value, dots);
  };

  /** 指定した拍が連符グループに属していれば、その連符グループを解除して通常の音符・休符に戻す */
  GT.clearTupletAt = function (m, bi) {
    const b = m.beats[bi];
    if (!b || !b.tuplet) return null;
    const g = b.tuplet.g;
    const starts = GT.starts(m);
    const idx = [];
    m.beats.forEach((x, i) => {
      if (x.tuplet && x.tuplet.g === g) idx.push(i);
    });
    if (!idx.length) return null;
    const startTick = starts[idx[0]] || 0;
    const grp = idx.map(i => m.beats[i]);
    const total = grp.reduce((a, x) => a + GT.beatTicks(x), 0);
    const src = grp.find(x => !x.rest) || grp[0];
    const durs = GT.ticksToDurations(total);
    const repl = durs.map((d, di) => {
      if (di === 0 && src && !src.rest) {
        const nb = GT.clone(src);
        nb.id = GT.uid();
        nb.tuplet = null;
        nb.value = d.value;
        nb.dots = d.dots;
        delete nb.ticks;
        delete nb.full;
        return nb;
      }
      const rb = GT.newBeat({ value: d.value, dots: d.dots, rest: true, notes: [] });
      if (di === 0 && grp[0]) {
        if (grp[0].chord) rb.chord = grp[0].chord;
        if (grp[0].text) rb.text = grp[0].text;
      }
      return rb;
    });
    m.beats.splice(idx[0], idx.length, ...repl);
    GT.normalize(m);
    return { startTick, totalTicks: total };
  };

  /**
   * 連符を作成する（3連符・5連符・6連符・7連符・任意の「何拍に音符をいくつ詰め込むか」カスタム連符に対応）
   * @param {object} m 対象小節
   * @param {number} bi 対象拍インデックス
   * @param {object} opts { n: 詰め込む音符数(2〜24), spanTicks: 対象長(ticks), beats: 対象拍数(4分音符基準), tick: 開始tick }
   */
  GT.applyTuplet = function (m, bi, opts) {
    opts = opts || {};
    const n = Math.max(2, Math.min(24, parseInt(opts.n, 10) || 3));
    let starts = GT.starts(m);
    let b = m.beats[bi] || m.beats[0];
    let startTick = opts.tick != null ? opts.tick : starts[bi] || 0;

    // すでに同じ位置に連符がある場合は一度解除して元の拍長に戻してから再構築
    let prevTotal = null;
    if (b && b.tuplet) {
      const prevN = b.tuplet.n || 3;
      const prevSpan = b.tuplet.spanTicks || 0;
      const cleared = GT.clearTupletAt(m, bi);
      if (cleared) {
        startTick = cleared.startTick;
        prevTotal = cleared.totalTicks;
        // 同じ種類の連符がトグル指定された場合は解除のみで完了
        if (opts.toggleIfSame && prevN === n && (!opts.spanTicks || Math.abs(prevSpan - opts.spanTicks) < 5)) {
          return { status: 'off', startTick };
        }
      }
      starts = GT.starts(m);
      bi = Math.max(0, GT.beatAt(m, startTick));
      b = m.beats[bi] || m.beats[0];
    }

    const cap = GT.cap(m);
    const maxAvail = Math.max(0, cap - startTick);
    if (maxAvail < 60) return { status: 'overflow' };

    let spanTicks = opts.spanTicks ? Math.round(opts.spanTicks) : 0;
    if (!spanTicks) {
      if (prevTotal) {
        spanTicks = prevTotal;
      } else if (b && !b.rest && !b.full) {
        spanTicks = GT.beatTicks(b);
      } else {
        spanTicks = opts.defaultSpanTicks || 480;
      }
    }
    if (spanTicks > maxAvail) {
      if (opts.strictSpan) return { status: 'overflow', maxBeats: Math.round((maxAvail / 480) * 100) / 100 };
      spanTicks = maxAvail;
    }
    if (spanTicks < 60) return { status: 'bad' };

    // 連符内の各拍の表示用音価（連桁・符尾の本数）を音楽理論に沿って自動決定
    const p2 = n === 2 ? 3 : Math.max(1, Math.pow(2, Math.floor(Math.log2(Math.max(2, n)))));
    const refNoteTicks = spanTicks / p2;
    const rawVal = GT.WHOLE / Math.max(15, refNoteTicks);
    let visVal = 8;
    let bestDiff = Infinity;
    for (const dv of GT.DUR_VALUES) {
      const diff = Math.abs(Math.log2(dv) - Math.log2(Math.max(1, rawVal)));
      if (diff < bestDiff) {
        bestDiff = diff;
        visVal = dv;
      }
    }

    // [startTick, startTick + spanTicks) の範囲に既存の音符があれば先頭から引き継ぐ
    const existingNotesBeats = [];
    let p = 0;
    for (const xb of m.beats) {
      const xt = GT.beatTicks(xb);
      if (p >= startTick && p < startTick + spanTicks && (!xb.rest || xb.chord || xb.text)) {
        existingNotesBeats.push(GT.clone(xb));
      }
      p += xt;
    }

    const g = GT.uid();
    const baseTick = Math.floor(spanTicks / n);
    const remTicks = spanTicks - baseTick * n;
    const beatsCount = Math.round((spanTicks / 480) * 100) / 100;

    const tupBeats = [];
    for (let i = 0; i < n; i++) {
      const itemTicks = baseTick + (i < remTicks ? 1 : 0);
      const src = existingNotesBeats[i];
      const nb = src
        ? Object.assign(GT.clone(src), {
            id: GT.uid(),
            value: visVal,
            dots: 0,
          })
        : GT.newBeat({ value: visVal, dots: 0, rest: true, notes: [] });
      delete nb.ticks;
      delete nb.full;
      nb.tuplet = {
        n,
        beats: beatsCount,
        spanTicks,
        ticks: itemTicks,
        g,
      };
      tupBeats.push(nb);
    }

    GT.writeBeatsAt(m, startTick, tupBeats);
    return { status: 'on', n, beats: beatsCount, spanTicks, startTick };
  };

  /** 3連符の切替（互換API） */
  GT.toggleTuplet = function (m, bi, defaultSpanTicks) {
    const res = GT.applyTuplet(m, bi, {
      n: 3,
      defaultSpanTicks: defaultSpanTicks || 480,
      toggleIfSame: true,
    });
    return res.status;
  };

  GT.makeTupletRests = (value) => {
    const g = GT.uid(), v2 = value * 2;
    return [0, 1, 2].map(() => GT.newBeat({ value: v2, tuplet: { n: 3, g } }));
  };

  /** 拍（beat）を削除して小節内で左へ詰める（末尾は休符で補う） */
  GT.deleteBeat = function (m, bi) {
    const b = m.beats[bi];
    if (b.tuplet) { b.rest = true; b.notes = []; }
    else m.beats.splice(bi, 1);
    GT.normalize(m);
  };

  /** カーソル位置に休符を挿入（小節内で右へ押し出し、末尾の休符を消費） */
  GT.insertRestAt = function (m, bi, ticks) {
    m.beats.splice(bi, 0, GT.newRest(ticks));
    // 挿入した休符が直後の休符と結合して消えないよう、一時的にプレースホルダとして扱う
    GT.normalize(m);
  };

  /**
   * 元の楽譜から指定された練習箇所 (clip) の拍だけを抽出し、
   * 小節の先頭（1小節目の1拍目）から詰め直して再計算した練習専用スコアを生成する
   */
  GT.extractPracticeScore = function (score, clip) {
    const maxMi = Math.max(0, score.measures.length - 1);
    const sMi = Math.max(0, Math.min(maxMi, Number(clip.startMi) || 0));
    const eMi = Math.max(sMi, Math.min(maxMi, Number(clip.endMi != null ? clip.endMi : sMi)));
    const firstSrcM = score.measures[sMi] || score.measures[0];
    const baseTs = firstSrcM && firstSrcM.ts ? { n: firstSrcM.ts.n, d: firstSrcM.ts.d } : { n: 4, d: 4 };
    const cap = (baseTs.n * GT.WHOLE) / baseTs.d;

    const sub = {
      version: 1,
      title: clip.name || `小節 ${sMi + 1}${eMi > sMi ? '〜' + (eMi + 1) : ''}`,
      composer: score.title || '',
      tempo: score.tempo || 100,
      tuning: (score.tuning || GT.TUNINGS[0].notes).slice(),
      tuningId: score.tuningId || 'standard',
      capo: score.capo || 0,
      key: score.key || 0,
      pitchShift: score.pitchShift || 0,
      memo: '',
      measures: [],
    };

    // 1. 選択された範囲の拍だけを順番に取り出す
    const selectedBeats = [];
    for (let mi = sMi; mi <= eMi; mi++) {
      const srcM = score.measures[mi];
      if (!srcM || !Array.isArray(srcM.beats)) continue;
      const b0 = mi === sMi && Number.isFinite(clip.startBi) ? Math.max(0, Math.min(srcM.beats.length - 1, clip.startBi)) : 0;
      const b1 = mi === eMi && Number.isFinite(clip.endBi) ? Math.max(b0, Math.min(srcM.beats.length - 1, clip.endBi)) : srcM.beats.length - 1;
      for (let bi = b0; bi <= b1; bi++) {
        const b = srcM.beats[bi];
        if (b) selectedBeats.push(GT.clone(b));
      }
    }

    // もし小節番号指定などで先頭や末尾に休符しか無い拍が含まれている場合、音符がある区間を優先して先頭から詰める
    const hasAnyNote = selectedBeats.some(b => !b.rest && b.notes && b.notes.length > 0);
    if (hasAnyNote) {
      while (selectedBeats.length > 1 && selectedBeats[0].rest) {
        selectedBeats.shift();
      }
      while (selectedBeats.length > 1 && selectedBeats[selectedBeats.length - 1].rest) {
        selectedBeats.pop();
      }
    }

    if (!selectedBeats.length) {
      sub.measures.push(GT.newMeasure(baseTs));
      return sub;
    }

    // 先頭拍は前の選択外拍からのタイを解除し、確実に発音させる
    if (selectedBeats[0] && !selectedBeats[0].rest && Array.isArray(selectedBeats[0].notes)) {
      delete selectedBeats[0].autoTied;
      selectedBeats[0].notes.forEach(n => delete n.tie);
    }

    // 2. 抽出した拍列を「1小節目の頭 (tick = 0)」から順番に詰め直して小節を再構成する
    const makeFreshMeasure = () => ({
      id: GT.uid(),
      ts: { n: baseTs.n, d: baseTs.d },
      beats: [],
      repStart: false,
      repEnd: 0,
      section: '',
      memo: '',
    });

    let curM = makeFreshMeasure();
    let curTick = 0;

    for (let idx = 0; idx < selectedBeats.length; idx++) {
      const b = selectedBeats[idx];
      const bTicks = GT.beatTicks(b);

      if (b.tuplet) {
        if (curTick + bTicks > cap + 1 && curM.beats.length > 0) {
          sub.measures.push(curM);
          curM = makeFreshMeasure();
          curTick = 0;
        }
        const cb = GT.clone(b);
        cb.id = GT.uid();
        delete cb.full;
        curM.beats.push(cb);
        curTick += bTicks;
        if (curTick >= cap - 1) {
          sub.measures.push(curM);
          curM = makeFreshMeasure();
          curTick = 0;
        }
        continue;
      }

      // 通常音符・休符：現在の小節にそのまま収まる場合
      if (curTick + bTicks <= cap) {
        if (b.rest) {
          const durs = GT.ticksToDurations(bTicks);
          durs.forEach((d, di) => {
            const rb = GT.newBeat({ value: d.value, dots: d.dots, rest: true, notes: [] });
            if (di === 0 && b.chord) rb.chord = b.chord;
            if (di === 0 && b.text) rb.text = b.text;
            curM.beats.push(rb);
          });
        } else {
          const cb = GT.clone(b);
          cb.id = GT.uid();
          delete cb.ticks;
          delete cb.full;
          curM.beats.push(cb);
        }
        curTick += bTicks;
        if (curTick >= cap) {
          sub.measures.push(curM);
          curM = makeFreshMeasure();
          curTick = 0;
        }
        continue;
      }

      // 小節の頭から詰め直した結果、この拍が新しい小節線をまたぐ場合：小節境界で分割してタイで繋ぐ
      let rem = bTicks;
      let firstChunk = true;
      while (rem > 0) {
        if (curTick >= cap) {
          sub.measures.push(curM);
          curM = makeFreshMeasure();
          curTick = 0;
        }
        const space = cap - curTick;
        const take = Math.min(rem, space);
        const durs = GT.ticksToDurations(take);
        for (const d of durs) {
          if (b.rest) {
            const rb = GT.newBeat({ value: d.value, dots: d.dots, rest: true, notes: [] });
            if (firstChunk && b.chord) rb.chord = b.chord;
            if (firstChunk && b.text) rb.text = b.text;
            curM.beats.push(rb);
          } else if (firstChunk) {
            const cb = GT.clone(b);
            cb.id = GT.uid();
            cb.value = d.value;
            cb.dots = d.dots;
            delete cb.ticks;
            delete cb.full;
            curM.beats.push(cb);
          } else {
            curM.beats.push(GT.makeTiedBeat(b, d));
          }
          firstChunk = false;
          curTick += d.ticks;
        }
        rem -= take;
        if (curTick >= cap) {
          sub.measures.push(curM);
          curM = makeFreshMeasure();
          curTick = 0;
        }
      }
    }

    if (curM.beats.length > 0) {
      GT.normalize(curM);
      sub.measures.push(curM);
    }
    if (!sub.measures.length) {
      sub.measures.push(GT.newMeasure(baseTs));
    }

    // ループでの反復練習がしやすいよう、最後に1小節分の「何もない空の小節（カウント・準備用）」を自動追加する
    const tailEmptyM = makeFreshMeasure();
    tailEmptyM.keepInPlayback = true;
    const beatVal = GT.DUR_VALUES.includes(baseTs.d) ? baseTs.d : 4;
    for (let k = 0; k < baseTs.n; k++) {
      tailEmptyM.beats.push(GT.newBeat({ value: beatVal, dots: 0, rest: true, notes: [] }));
    }
    sub.measures.push(tailEmptyM);
    sub.isPracticeScore = true;

    return sub;
  };

  /** 読み込んだスコアを検証・補正 */
  GT.prepare = function (s) {
    if (!s || !Array.isArray(s.measures)) throw new Error('不正なファイルです');
    s.tuning = Array.isArray(s.tuning) && s.tuning.length ? s.tuning : GT.TUNINGS[0].notes.slice();
    s.capo = s.capo || 0; s.key = s.key || 0; s.tempo = s.tempo || 100;
    s.pitchShift = Number.isFinite(Number(s.pitchShift)) ? Number(s.pitchShift) : 0;
    s.memo = typeof s.memo === 'string' ? s.memo : '';
    s.title = s.title || '無題のスコア'; s.composer = s.composer || '';
    if (!s.measures.length) s.measures.push(GT.newMeasure({ n: 4, d: 4 }));
    for (const m of s.measures) {
      m.id = m.id || GT.uid();
      m.ts = m.ts || { n: 4, d: 4 };
      m.memo = typeof m.memo === 'string' ? m.memo : '';
      m.beats = Array.isArray(m.beats) ? m.beats : [];
      for (const b of m.beats) {
        b.id = GT.uid();
        b.notes = Array.isArray(b.notes) ? b.notes.filter(n => n.s >= 1 && n.s <= s.tuning.length) : [];
        if (!b.rest && !b.notes.length) b.rest = true;
      }
      GT.normalize(m);
    }
    const maxMi = Math.max(0, s.measures.length - 1);
    s.practiceClips = Array.isArray(s.practiceClips)
      ? s.practiceClips
          .filter(c => c && typeof c === 'object')
          .map(c => {
            const startMi = Math.max(0, Math.min(maxMi, parseInt(c.startMi, 10) || 0));
            const endMi = Math.max(startMi, Math.min(maxMi, parseInt(c.endMi != null ? c.endMi : startMi, 10) || startMi));
            const spd = Number(c.speed);
            return {
              id: c.id || GT.uid(),
              name: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : `小節 ${startMi + 1}${endMi > startMi ? '〜' + (endMi + 1) : ''}`,
              startMi,
              endMi,
              startBi: Number.isFinite(c.startBi) ? c.startBi : null,
              endBi: Number.isFinite(c.endBi) ? c.endBi : null,
              trimBeats: !!c.trimBeats,
              speed: Number.isFinite(spd) && spd >= 0.25 && spd <= 2.0 ? Math.round(spd * 20) / 20 : 1.0,
              createdAt: c.createdAt || Date.now(),
            };
          })
      : [];
    return s;
  };
})();
