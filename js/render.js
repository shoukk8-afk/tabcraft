/* TabCraft — render.js
 * レイアウト計算と SVG 描画（五線譜 + TAB 譜、各種奏法記号、小節線のドラッグ幅調節対応）。
 * 五線譜はデフォルトで「オクターブを固定し音名（C〜B）だけ合わせる見やすい表示」に対応。
 */
(function () {
  'use strict';
  const GT = window.GT;
  const R = (GT.R = {});
  const W = 1140, H = 1520, ML = 14, MR = 14, LS = 8, TS = 12, NX = 12, TITLE_H = 104;
  Object.assign(R, { W, H, ML, MR, LS, TS, NX });

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const r1 = v => Math.round(v * 10) / 10;
  const ln = (x1, y1, x2, y2, cls) => `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" class="${cls || 'sl'}"/>`;
  const tx = (x, y, s, cls, extra) => `<text x="${r1(x)}" y="${r1(y)}" class="${cls}"${extra || ''}>${esc(s)}</text>`;
  const rc = (x, y, w, h, cls) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" class="${cls}"/>`;
  const pth = (d, cls) => `<path d="${d}" class="${cls}"/>`;

  /* ---------- 音名表記 ---------- */
  const SH = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]];
  const FL = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
  const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6], FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
  const STEP = [0, 2, 4, 5, 7, 9, 11];
  const SHARP_POS = [8, 5, 9, 6, 3, 7, 4], FLAT_POS = [4, 7, 3, 6, 2, 5, 1];
  R.STEP = STEP;
  R.keyAlter = (l, key) =>
    key > 0 ? (SHARP_ORDER.indexOf(l) < key ? 1 : 0) : key < 0 ? (FLAT_ORDER.indexOf(l) < -key ? -1 : 0) : 0;

  /**
   * midi → 譜表位置 (0 = E4 = 第1線)
   * pitchOnly=true のとき、オクターブに関係なく五線内の見やすい1オクターブ (C4〜B4: pos -2〜4) に音名だけで配置する
   */
  R.spell = (midi, key, pitchOnly) => {
    const pc = ((midi % 12) + 12) % 12;
    const oct = pitchOnly ? 4 : Math.floor(midi / 12) - 1;
    const [l, a] = (key < 0 ? FL : SH)[pc];
    return { l, a, oct, pos: oct * 7 + l - 30 };
  };

  R.posToMidi = (pos, key) => {
    const abs = pos + 30, oct = Math.floor(abs / 7), l = ((abs % 7) + 7) % 7;
    return (oct + 1) * 12 + STEP[l] + R.keyAlter(l, key);
  };

  R.KEYS = [
    [-7, 'C♭ / A♭m'], [-6, 'G♭ / E♭m'], [-5, 'D♭ / B♭m'], [-4, 'A♭ / Fm'], [-3, 'E♭ / Cm'], [-2, 'B♭ / Gm'], [-1, 'F / Dm'],
    [0, 'C / Am'], [1, 'G / Em'], [2, 'D / Bm'], [3, 'A / F#m'], [4, 'E / C#m'], [5, 'B / G#m'], [6, 'F# / D#m'], [7, 'C# / A#m'],
  ];

  const levels = v => (v >= 8 ? Math.round(Math.log2(v / 4)) : 0);
  const BEND_LABEL = { 0.25: '¼', 0.5: '½', 1: 'full', 1.5: '1½', 2: '2', 2.5: '2½', 3: '3' };
  R.bendLabel = a => BEND_LABEL[a] || String(a);

  /* ---------- 連桁グループ ---------- */
  R.beamGroups = function (m, pred) {
    const unit = m.ts.d === 8 && m.ts.n % 3 === 0 ? 720 : m.ts.d === 2 ? 960 : 480;
    const groups = [];
    let cur = [], curKey = null, p = 0;
    m.beats.forEach((b, bi) => {
      const t = GT.beatTicks(b);
      const key = b.tuplet ? 't' + b.tuplet.g : 'u' + Math.floor(p / unit);
      if (pred(b)) {
        if (cur.length && key === curKey && cur[cur.length - 1] === bi - 1) cur.push(bi);
        else { if (cur.length > 1) groups.push(cur); cur = [bi]; curKey = key; }
      } else { if (cur.length > 1) groups.push(cur); cur = []; curKey = null; }
      p += t;
    });
    if (cur.length > 1) groups.push(cur);
    return groups;
  };

  /* ---------- レイアウト（1段4小節基準のコンパクト幅 ＆ 小節線ドラッグ m.userW に対応） ---------- */
  function beatWidth(b) {
    const t = GT.beatTicks(b);
    let w = 10 + 15 * Math.sqrt(t / 480);
    if (!b.rest) {
      if (b.notes.some(n => n.bend)) w += 7;
      if (b.notes.some(n => n.harm === 'N' || n.ghost || n.tie)) w += 3;
      if (b.notes.some(n => n.slideIn)) w += 4;
      if (b.notes.some(n => n.slide || n.slideOut || n.hp)) w += 2;
      if (b.notes.some(n => n.f >= 10)) w += 2;
      if (b.arp) w += 4;
    }
    if (b.chord) w = Math.max(w, b.chord.length * 5.8 + 6);
    return w;
  }

  function geom(view, nS) {
    const showStd = view.mode !== 'tab';
    const pitchOnly = view.mode !== 'both_oct';
    const g = {
      showStd,
      pitchOnly,
      isExport: !!(view.isExport || view.isPracticePopup),
      isPracticePopup: !!view.isPracticePopup,
      rhythm: true,
      sectionY: 13,
      textY: 13,
      chordBandTop: 10,
      chordBandH: 20,
      chordY: 24,
    };
    if (showStd) {
      g.stdTop = 36;
      g.stdBot = g.stdTop + 4 * LS;
      g.tabTop = g.stdBot + (pitchOnly ? 44 : 62);
    } else {
      g.chordBandTop = 12;
      g.chordBandH = 20;
      g.chordY = 26;
      g.tabTop = 66;
    }
    g.tabBot = g.tabTop + (nS - 1) * TS;
    g.memoTop = g.tabBot + (g.rhythm ? 31 : 12);
    g.memoH = 20;
    g.memoY = g.memoTop + 14;
    // 下段の上部(コード欄)と上段の下部(メモ欄)が絶対に誤判定されないよう、段間に明確なセパレート余白(16px)を確保しつつ全体をコンパクト化
    g.h = g.memoTop + g.memoH + 16;
    return g;
  }

  R.layout = function (score, view) {
    const nS = score.tuning.length;
    const g = geom(view, nS);
    const headerW = (g.showStd ? 36 + Math.abs(score.key) * 8 : 30) + 4;
    const avail = W - ML - MR - headerW;

    const ms = [];
    let prevTs = null;
    score.measures.forEach((m, mi) => {
      const showTs = !prevTs || prevTs.n !== m.ts.n || prevTs.d !== m.ts.d;
      prevTs = m.ts;
      const bws = m.beats.map(beatWidth);
      const pre = 8 + (showTs ? 22 : 0) + (m.repStart ? 12 : 0);
      const post = 6 + (m.repEnd ? 12 : 0);
      const sumBw = bws.reduce((a, c) => a + c, 0);
      const rawNat = pre + post + sumBw;
      const minW = pre + post + Math.max(32, sumBw * 0.45);
      const hasUser = typeof m.userW === 'number' && m.userW > 0;
      const userW = hasUser ? Math.max(minW, Math.min(avail, m.userW)) : null;
      ms.push({ mi, showTs, bws, pre, post, sumBw, rawNat, minW, hasUser, userW });
    });

    // 段（システム）への割り当て：自動幅のときは常に1行4小節に固定
    const systems = [];
    let cur = [];
    const canFitRow = list => {
      const anyUser = list.some(x => x.hasUser);
      if (!anyUser) return list.length <= 4;
      let req = 0;
      for (const x of list) {
        if (x.hasUser) req += x.userW;
        else req += Math.max(x.minW, x.rawNat * 0.65);
      }
      return req <= avail + 0.5;
    };

    for (const M of ms) {
      if (cur.length && !canFitRow(cur.concat([M]))) {
        systems.push(cur);
        cur = [];
      }
      cur.push(M);
    }
    if (cur.length) systems.push(cur);

    const isPopup = !!view.isPracticePopup;
    const L = { pages: [{ systems: [] }], systems: [], ms: new Array(ms.length), g, nS, headerW, avail, isPracticePopup: isPopup };
    let page = 0, y = isPopup ? 16 : TITLE_H;

    systems.forEach((sm, si) => {
      if (!isPopup && y + g.h > H - 40) { page++; y = 50; L.pages.push({ systems: [] }); }
      const sys = { page, idx: si, top: y, bot: y + g.h, mis: sm.map(M => M.mi), x0: ML, xStart: ML + headerW };
      if (g.showStd) { sys.stdTop = y + g.stdTop; sys.stdBot = y + g.stdBot; }
      sys.tabTop = y + g.tabTop; sys.tabBot = y + g.tabBot;

      // 各小節の最終幅 targetW を決定
      const targetWs = new Array(sm.length);
      const userLocked = sm.filter(M => M.hasUser);
      const unLocked = sm.filter(M => !M.hasUser);

      if (userLocked.length === 0) {
        // 全て自動幅：常に1行4小節で段幅いっぱいにフィット（4小節未満の最終段は1小節=1/4幅基準、練習ポップアップ時は段幅全体に大きく広げる）
        const fixed = sm.reduce((a, M) => a + M.pre + M.post, 0);
        const sumBwAll = Math.max(1, sm.reduce((a, M) => a + M.sumBw, 0));
        const rowTargetW = sm.length < 4 && !isPopup ? avail * (sm.length / 4) : avail;
        const scale = Math.max(0.15, (rowTargetW - fixed) / sumBwAll);
        sm.forEach((M, idx) => {
          targetWs[idx] = M.pre + M.post + M.sumBw * scale;
        });
      } else if (unLocked.length === 0) {
        // 全てユーザー指定幅（段末の小節線も自由に伸縮可能）
        sm.forEach((M, idx) => {
          targetWs[idx] = M.userW;
        });
      } else {
        // 一部がユーザー指定幅、残りが自動幅
        const lockedSum = userLocked.reduce((a, M) => a + M.userW, 0);
        const remAvail = Math.max(0, avail - lockedSum);
        const unFixed = unLocked.reduce((a, M) => a + M.pre + M.post, 0);
        const unBwSum = unLocked.reduce((a, M) => a + M.sumBw, 0);
        const last = si === systems.length - 1;
        const unRawSum = unLocked.reduce((a, M) => a + M.rawNat, 0);
        const scale = last && sm.length < 4 && lockedSum + unRawSum < avail * 0.78
          ? 1
          : Math.max(0.5, (remAvail - unFixed) / Math.max(1, unBwSum));
        sm.forEach((M, idx) => {
          targetWs[idx] = M.hasUser ? M.userW : Math.max(M.minW, M.pre + M.post + M.sumBw * scale);
        });
      }

      let x = sys.xStart;
      sm.forEach((M, idx) => {
        const m = score.measures[M.mi];
        const mWidth = targetWs[idx];
        const innerScale = Math.max(0.2, (mWidth - M.pre - M.post) / Math.max(1, M.sumBw));
        const mw = { sys: si, x, pre: M.pre, post: M.post, minW: M.minW, showTs: M.showTs, beats: [] };
        let bx = x + M.pre, p = 0;
        m.beats.forEach((b, bi) => {
          const bw = M.bws[bi] * innerScale, t = GT.beatTicks(b);
          mw.beats.push({ x: bx, w: bw, s: p, t });
          bx += bw; p += t;
        });
        mw.end = x + mWidth;
        mw.w = mWidth;
        L.ms[M.mi] = mw;
        x = mw.end;
      });
      sys.xEnd = x;
      L.systems.push(sys);
      L.pages[page].systems.push(si);
      y += g.h;
    });
    L.compactH = Math.max(220, y + 18);
    return L;
  };

  /* ---------- 五線譜の符頭・符幹計算 ---------- */
  function computeStd(score, L, F, byM) {
    const key = score.key;
    const pitchOnly = L.g.pitchOnly;
    for (const mi in byM) {
      const fs = byM[mi], m = score.measures[mi], sys = fs[0].sys;
      const yp = pos => sys.stdBot - (pos * LS) / 2;
      const acc = {};
      fs.forEach(f => {
        if (f.b.rest) return;
        let rawHeads = f.b.notes
          .map(n => {
            const sp = R.spell(GT.pitch(score, n) + 12, key, pitchOnly);
            return { n, pos: sp.pos, l: sp.l, a: sp.a, oct: sp.oct, y: yp(sp.pos), dx: 0 };
          })
          .sort((a, c) => a.pos - c.pos);

        if (pitchOnly && rawHeads.length > 1) {
          const dedup = [];
          for (const h of rawHeads) {
            const ex = dedup.find(x => x.pos === h.pos && x.a === h.a);
            if (!ex) dedup.push(h);
            else if (h.n.hp || h.n.slide || h.n.tie || h.n.bend) ex.n = h.n;
          }
          rawHeads = dedup;
        }

        rawHeads.forEach(h => {
          const k = h.l + '_' + h.oct;
          const cur = k in acc ? acc[k] : R.keyAlter(h.l, key);
          if (h.a !== cur && !h.n.tie) h.acc = h.a;
          acc[k] = h.a;
        });
        f.heads = rawHeads;
      });
      const groups = R.beamGroups(m, b => !b.rest && b.value >= 8);
      const inGroup = {};
      groups.forEach(gr => gr.forEach(bi => (inGroup[bi] = gr)));
      const setStem = (f, dir) => {
        const hs = f.heads, lo = hs[0], hi = hs[hs.length - 1];
        if (dir === 1) { for (let i = 1; i < hs.length; i++) if (hs[i].pos - hs[i - 1].pos === 1 && !hs[i - 1].dx) hs[i].dx = 9; }
        else { for (let i = hs.length - 2; i >= 0; i--) if (hs[i + 1].pos - hs[i].pos === 1 && !hs[i + 1].dx) hs[i].dx = -9; }
        f.dir = dir;
        if (f.b.value <= 1) { f.stem = null; return; }
        const lv = levels(f.b.value);
        const len = 3.2 * LS + Math.max(0, lv - 2) * 5.5;
        const x = f.x + (dir === 1 ? 4.4 : -4.4);
        let yEnd = dir === 1 ? hi.y - len : lo.y + len;
        const mid = yp(4);
        if (dir === 1) yEnd = Math.min(yEnd, mid); else yEnd = Math.max(yEnd, mid);
        f.stem = { x, y1: dir === 1 ? lo.y : hi.y, yEnd };
      };
      fs.forEach(f => {
        if (f.b.rest || inGroup[f.bi]) return;
        const lo = f.heads[0], hi = f.heads[f.heads.length - 1];
        setStem(f, (lo.pos + hi.pos) / 2 >= 4 ? -1 : 1);
      });
      groups.forEach(gr => {
        const gf = gr.map(bi => fs[bi]);
        let sum = 0;
        gf.forEach(f => (sum += f.heads[0].pos + f.heads[f.heads.length - 1].pos));
        const dir = sum / (gf.length * 2) >= 4 ? -1 : 1;
        gf.forEach(f => { setStem(f, dir); f.inBeam = true; });
        const len = 3.2 * LS;
        const ideal = f => {
          const lv = levels(f.b.value);
          const l = len + Math.max(0, lv - 2) * 5.5;
          return dir === 1 ? f.heads[f.heads.length - 1].y - l : f.heads[0].y + l;
        };
        const first = gf[0], last = gf[gf.length - 1];
        let y1 = ideal(first);
        const y2 = ideal(last);
        const dx = last.stem.x - first.stem.x || 1;
        const slope = Math.max(-0.1, Math.min(0.1, (y2 - y1) / dx));
        let off = 0;
        gf.forEach(f => {
          const ly = y1 + slope * (f.stem.x - first.stem.x);
          const id = ideal(f);
          if (dir === 1) off = Math.min(off, id - ly); else off = Math.max(off, id - ly);
        });
        y1 += off;
        gf.forEach(f => (f.stem.yEnd = y1 + slope * (f.stem.x - first.stem.x)));
        first.beamGroup = { gf, dir, slope, y1, x1: first.stem.x };
      });
    }
  }

  /* ---------- 部品 ---------- */
  function flagsPath(x, y, dir, n) {
    let s = '';
    for (let i = 0; i < n; i++) {
      const yy = y + dir * i * 6;
      if (dir === 1) s += pth(`M${r1(x)} ${r1(yy)}c1 5 9 7 7 15c0-6-4-9-7-10z`, 'flag');
      else s += pth(`M${r1(x)} ${r1(yy)}c1-5 9-7 7-15c0 6-4 9-7 10z`, 'flag');
    }
    return s;
  }

  function beamPaths(gf, xOf, dir, y1, slope, x1) {
    const BT = 4, GAP = 6.5;
    const yAt = x => y1 + slope * (x - x1);
    const lv = f => levels(f.b.value);
    const seg = (xa, xb, level) => {
      const off = dir === 1 ? level * GAP : -level * GAP;
      const t = dir === 1 ? BT : -BT;
      const ya = yAt(xa) + off, yb = yAt(xb) + off;
      return pth(`M${r1(xa)} ${r1(ya)}L${r1(xb)} ${r1(yb)}L${r1(xb)} ${r1(yb + t)}L${r1(xa)} ${r1(ya + t)}Z`, 'beam');
    };
    let s = seg(xOf(gf[0]), xOf(gf[gf.length - 1]), 0);
    for (let L = 2; L <= 3; L++) {
      for (let i = 0; i < gf.length; i++) {
        if (lv(gf[i]) < L) continue;
        const nextOk = i + 1 < gf.length && lv(gf[i + 1]) >= L;
        const prevOk = i > 0 && lv(gf[i - 1]) >= L;
        if (nextOk) s += seg(xOf(gf[i]), xOf(gf[i + 1]), L - 1);
        else if (!prevOk) {
          const x = xOf(gf[i]);
          s += i < gf.length - 1 ? seg(x, x + 8, L - 1) : seg(x - 8, x, L - 1);
        }
      }
    }
    return s;
  }

  function restGlyph(x, y, value, dots) {
    let s = '';
    if (value === 1) s += rc(x - 6, y - LS, 12, 4.5, 'rest');
    else if (value === 2) s += rc(x - 6, y - 4.5, 12, 4.5, 'rest');
    else if (value === 4) s += pth(`M${r1(x - 3)} ${r1(y - 11)}L${r1(x + 3)} ${r1(y - 4)}L${r1(x - 2)} ${r1(y + 1)}L${r1(x + 3)} ${r1(y + 6)}Q${r1(x - 4)} ${r1(y + 3)} ${r1(x - 1)} ${r1(y + 11)}`, 'qrest');
    else {
      const n = levels(value);
      const sx = x + 3, sy = y - 6;
      s += ln(sx, sy, sx - 1.2 - n * 1.6, sy + 8 + n * 6, 'rstem');
      for (let k = 0; k < n; k++) {
        const ky = sy + k * 6, kx = sx - k * 1.6;
        s += `<circle cx="${r1(kx - 6)}" cy="${r1(ky + 1.5)}" r="2.2" class="rest"/>`;
        s += pth(`M${r1(kx - 6)} ${r1(ky + 2)}Q${r1(kx - 2)} ${r1(ky + 3)} ${r1(kx)} ${r1(ky)}`, 'rstem');
      }
    }
    if (dots) s += `<circle cx="${r1(x + 9)}" cy="${r1(y - LS / 2)}" r="1.6" class="rest"/>`;
    return s;
  }

  function fretLabel(n) {
    if (n.dead) return 'x';
    if (n.harm === 'N') return '<' + n.f + '>';
    if (n.ghost || n.tie) return '(' + n.f + ')';
    return String(n.f);
  }

  function zigzag(x0, x1, y, a) {
    let d = `M${r1(x0)} ${r1(y)}`;
    let i = 0;
    for (let x = x0 + 3; x <= x1; x += 3, i++) d += `L${r1(x)} ${r1(y + (i % 2 ? a : -a))}`;
    return d;
  }

  function arrowUp(x, y) { return `<polygon points="${r1(x)},${r1(y)} ${r1(x - 3)},${r1(y + 6)} ${r1(x + 3)},${r1(y + 6)}" class="arw"/>`; }
  function arrowDown(x, y) { return `<polygon points="${r1(x)},${r1(y)} ${r1(x - 3)},${r1(y - 6)} ${r1(x + 3)},${r1(y - 6)}" class="arw"/>`; }

  function slur(xa, ya, xb, yb, up) {
    const dir = up ? -1 : 1;
    const h = Math.min(16, 8 + (xb - xa) * 0.06);
    const mx = (xa + xb) / 2, my = (ya + yb) / 2 + dir * h;
    const my2 = my - dir * 2.4;
    return pth(`M${r1(xa)} ${r1(ya)}Q${r1(mx)} ${r1(my)} ${r1(xb)} ${r1(yb)}Q${r1(mx)} ${r1(my2)} ${r1(xa)} ${r1(ya)}Z`, 'slur');
  }

  function accPath(a) { return a === 1 ? '♯' : a === -1 ? '♭' : '♮'; }

  /* ---------- 描画本体 ---------- */
  const SVG_STYLE = `<style>
.sl{stroke:#333;stroke-width:.9}.bl{stroke:#111;stroke-width:1.2}.blk{stroke:#111;stroke-width:3.4}
.stem{stroke:#111;stroke-width:1.2}.ledger{stroke:#111;stroke-width:1.1}
.nh{fill:#111}.hh{fill:#fff;stroke:#111;stroke-width:1.4}.flag,.beam,.rest,.arw{fill:#111}
.qrest{fill:none;stroke:#111;stroke-width:2.3;stroke-linejoin:round;stroke-linecap:round}
.rstem{fill:none;stroke:#111;stroke-width:1.4}
.fret{font:600 12px Arial,Helvetica,sans-serif;text-anchor:middle;fill:#111}
.fbg{fill:#fff}.slur{fill:#111;stroke:#111;stroke-width:.5}
.arc{fill:none;stroke:#111;stroke-width:1.1}.lnk{stroke:#111;stroke-width:1.3}
.lbl{font:italic 600 9px Arial,sans-serif;text-anchor:middle;fill:#111}
.lane{font:italic 700 10px Arial,sans-serif;fill:#111}.dash{stroke:#111;stroke-width:1;stroke-dasharray:4 3}
.vib{fill:none;stroke:#111;stroke-width:1.3;stroke-linejoin:round}
.mark{fill:none;stroke:#111;stroke-width:1.4}.markf{fill:#111}
.clef{font-family:'Segoe UI Symbol','Noto Music','Bravura',serif;font-size:44px;fill:#111}
.tabclef{font:700 15px Arial,sans-serif;text-anchor:middle;fill:#111}
.acc{font-family:'Segoe UI Symbol','Noto Music',serif;font-size:15px;text-anchor:middle;fill:#111}
.tsig{font:700 21px 'Times New Roman',serif;text-anchor:middle;fill:#111}
.tsigt{font:700 26px 'Times New Roman',serif;text-anchor:middle;fill:#111}
.mnum{font:11px Arial,sans-serif;fill:#666}
.chord-lane-bg{fill:#f8fafc;stroke:#cbd5e1;stroke-width:.9;stroke-dasharray:3 2}
.chord-placeholder{font:600 10.5px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#94a3b8}
.chord-badge{fill:#eff6ff;stroke:#93c5fd;stroke-width:1}
.chord{font:700 13px 'Segoe UI',Arial,sans-serif;fill:#0f172a}
.memo-lane-bg{fill:#fafafa;stroke:#e2e8f0;stroke-width:.8;stroke-dasharray:3 2}
.memo-placeholder{font:600 10px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#94a3b8}
.memo-box{fill:#fffbeb;stroke:#fcd34d;stroke-width:1}
.memo-txt{font:600 11.5px 'Segoe UI','Yu Gothic UI','Meiryo',sans-serif;fill:#451a03}
.btext{font:italic 600 11.5px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#334155}
.sect{font:700 11.5px Arial,sans-serif;fill:#fff}.sectbg{fill:#1e293b}
.title{font:700 30px 'Segoe UI','Yu Gothic UI','Meiryo',sans-serif;text-anchor:middle;fill:#111}
.comp{font:14px 'Segoe UI','Yu Gothic UI',sans-serif;text-anchor:end;fill:#333}
.info{font:13px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#333}
.score-memo{font:600 12px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#334155}
.over{fill:#fdecec}.overt{font:700 10px 'Segoe UI','Yu Gothic UI',sans-serif;fill:#d33}
.tup{font:italic 700 11px 'Times New Roman',serif;text-anchor:middle;fill:#111}
.pnum{font:11px Arial,sans-serif;fill:#999;text-anchor:middle}
.ghp{font:12px Arial,sans-serif;fill:#111;text-anchor:middle}
@media print{.editor-only{display:none!important}}
</style>`;

  R.render = function (score, L) {
    const F = [], idxOf = {}, byM = {};
    L.systems.forEach(sys =>
      sys.mis.forEach(mi => {
        const m = score.measures[mi];
        m.beats.forEach((b, bi) => {
          idxOf[b.id] = F.length;
          const bb = L.ms[mi].beats[bi];
          const f = { mi, bi, b, sys, bb, x: bb.x + NX, k: F.length };
          F.push(f);
          (byM[mi] = byM[mi] || []).push(f);
        });
      })
    );
    L.F = F; L.idxOf = idxOf;
    if (L.g.showStd) computeStd(score, L, F, byM);
    const svgH = L.isPracticePopup ? L.compactH || H : H;
    return L.pages.map((p, pi) => {
      const o = [];
      if (pi === 0 && !L.isPracticePopup) titleBlock(score, o);
      for (const si of p.systems) drawSystem(score, L, L.systems[si], F, byM, o);
      if (L.pages.length > 1 && !L.isPracticePopup) o.push(tx(W / 2, svgH - 16, `${pi + 1} / ${L.pages.length}`, 'pnum'));
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${svgH}" width="100%" data-page="${pi}">${SVG_STYLE}<rect width="${W}" height="${svgH}" fill="#fff"/>${o.join('')}<g class="ov"></g></svg>`;
    });
  };

  function titleBlock(score, o) {
    o.push(tx(W / 2, 46, score.title || '無題', 'title', ' data-role="title"'));
    if (score.composer) o.push(tx(W - MR, 76, score.composer, 'comp'));
    const ps = Number(score.pitchShift) || 0;
    const tempoInfo = ps
      ? `♩ = ${score.tempo}   ｜   Pitch Shift: ${ps > 0 ? '+' + ps : ps} 半音`
      : `♩ = ${score.tempo}`;
    o.push(tx(ML, 76, tempoInfo, 'info'));
    const std = GT.TUNINGS[0].notes;
    const t = score.tuning;
    const isStd = t.length === 6 && t.every((v, i) => v === std[i]);
    let line2 = [];
    if (!isStd) line2.push('チューニング: ' + t.map((v, i) => `${i + 1}=${GT.pcName(v)}`).join(' '));
    if (score.capo) line2.push(`Capo ${score.capo}`);
    if (score.memo) line2.push(`📝 ${score.memo}`);
    if (line2.length) o.push(tx(ML, 95, line2.join('   '), 'score-memo', ' data-role="score-memo"'));
  }

  function drawSystem(score, L, sys, F, byM, o) {
    const g = L.g, nS = L.nS, x0 = sys.x0, x1 = sys.xEnd;
    if (g.showStd) for (let i = 0; i < 5; i++) o.push(ln(x0, sys.stdTop + i * LS, x1, sys.stdTop + i * LS));
    for (let i = 0; i < nS; i++) o.push(ln(x0, sys.tabTop + i * TS, x1, sys.tabTop + i * TS));
    o.push(ln(x0, g.showStd ? sys.stdTop : sys.tabTop, x0, sys.tabBot, 'bl'));
    if (g.showStd) {
      o.push(tx(x0 + 4, sys.stdBot + 7, '𝄞', 'clef'));
      o.push(tx(x0 + 16, sys.stdBot + 20, '8', 'lbl'));
      const k = score.key;
      const list = k > 0 ? SHARP_POS.slice(0, k) : FLAT_POS.slice(0, -k);
      list.forEach((p, i) => {
        const y = sys.stdBot - (p * LS) / 2;
        o.push(tx(x0 + 36 + i * 8, y + (k > 0 ? 5 : 3), k > 0 ? '♯' : '♭', 'acc'));
      });
    }
    const mid = (sys.tabTop + sys.tabBot) / 2;
    const sz = nS >= 6 ? 14 : 11;
    o.push(tx(x0 + 12, mid - sz + 5, 'T', 'tabclef'), tx(x0 + 12, mid + 5, 'A', 'tabclef'), tx(x0 + 12, mid + sz + 5, 'B', 'tabclef'));
    for (const mi of sys.mis) drawMeasure(score, L, mi, sys, F, byM, o);
    drawLinks(score, L, sys, F, o);
    drawRuns(L, sys, F, o);
  }

  function barline(o, L, sys, x, kind) {
    const g = L.g;
    const spans = [];
    if (g.showStd) spans.push([sys.stdTop, sys.stdBot]);
    spans.push([sys.tabTop, sys.tabBot]);
    for (const [a, b] of spans) {
      if (kind === 'thin') o.push(ln(x, a, x, b, 'bl'));
      else if (kind === 'final') { o.push(ln(x - 6, a, x - 6, b, 'bl')); o.push(ln(x - 1.7, a, x - 1.7, b, 'blk')); }
      else if (kind === 'repEnd') {
        o.push(ln(x - 6, a, x - 6, b, 'bl')); o.push(ln(x - 1.7, a, x - 1.7, b, 'blk'));
        const c = (a + b) / 2, d = b - a > 40 ? TS * 0.5 + 2 : LS / 2 + 1;
        o.push(`<circle cx="${r1(x - 11)}" cy="${r1(c - d)}" r="2" class="markf"/><circle cx="${r1(x - 11)}" cy="${r1(c + d)}" r="2" class="markf"/>`);
      } else if (kind === 'repStart') {
        o.push(ln(x + 1.7, a, x + 1.7, b, 'blk')); o.push(ln(x + 6, a, x + 6, b, 'bl'));
        const c = (a + b) / 2, d = b - a > 40 ? TS * 0.5 + 2 : LS / 2 + 1;
        o.push(`<circle cx="${r1(x + 11)}" cy="${r1(c - d)}" r="2" class="markf"/><circle cx="${r1(x + 11)}" cy="${r1(c + d)}" r="2" class="markf"/>`);
      }
    }
  }

  function drawMeasure(score, L, mi, sys, F, byM, o) {
    const m = score.measures[mi], M = L.ms[mi], g = L.g;
    const top = g.showStd ? sys.stdTop : sys.tabTop;
    if (GT.isOverflow(m)) {
      o.push(rc(M.x + 1, top - 10, M.w - 2, sys.tabBot - top + 20, 'over'));
      o.push(tx(M.x + 4, top - 12, '⚠ 拍数超過', 'overt'));
    }
    const isLast = mi === score.measures.length - 1;
    barline(o, L, sys, M.end, m.repEnd ? 'repEnd' : isLast ? 'final' : 'thin');
    if (m.repEnd > 2) o.push(tx(M.end - 4, top - 6, `×${m.repEnd}`, 'lane', ' text-anchor="end"'));
    if (m.repStart) barline(o, L, sys, M.x, 'repStart');
    if (M.showTs) {
      const xx = M.x + (m.repStart ? 12 : 0) + 12;
      if (g.showStd) {
        o.push(tx(xx, sys.stdTop + 15, m.ts.n, 'tsig'), tx(xx, sys.stdTop + 31, m.ts.d, 'tsig'));
      }
      const mid = (sys.tabTop + sys.tabBot) / 2;
      o.push(tx(xx, mid - 3, m.ts.n, 'tsigt'), tx(xx, mid + 21, m.ts.d, 'tsigt'));
    }
    const dispMNum = (m.origMi != null ? m.origMi : mi) + 1;
    if (mi === sys.mis[0]) o.push(tx(sys.x0 + 2, top - (g.showStd ? 14 : 52), dispMNum, 'mnum'));
    if (L.isPracticePopup && !m.section) {
      o.push(tx(M.x + 4, sys.top + 13, `小節 ${dispMNum}`, 'mnum'));
    }
    if (m.section) {
      const w = m.section.length * 8 + 12;
      o.push(rc(M.x + 2, sys.top + g.sectionY - 12, w, 16, 'sectbg'));
      o.push(tx(M.x + 8, sys.top + g.sectionY, m.section, 'sect'));
    }
    // 小節下部のメモ欄（入力済みのときのみ表示。未入力時は常時枠を出さず余白をスッキリさせる）
    if (m.memo) {
      o.push(`<rect x="${r1(M.x + 2)}" y="${r1(sys.top + g.memoTop)}" width="${r1(Math.max(16, M.w - 4))}" height="${r1(g.memoH)}" rx="4" class="memo-box"/>`);
      o.push(tx(M.x + 8, sys.top + g.memoY, '📝 ' + m.memo, 'memo-txt'));
    }
    const fs = byM[mi] || [];
    for (const f of fs) drawBeat(score, L, f, sys, M, o);
    if (g.showStd) for (const f of fs) if (f.beamGroup) {
      const bgp = f.beamGroup;
      o.push(beamPaths(bgp.gf, q => q.stem.x, bgp.dir, bgp.y1, bgp.slope, bgp.x1));
    }
    if (g.rhythm) {
      const yb = sys.tabBot + 26;
      const groups = R.beamGroups(m, b => !b.rest && b.value >= 8);
      const inG = {};
      groups.forEach(gr => gr.forEach(bi => (inG[bi] = 1)));
      for (const f of fs) {
        const b = f.b;
        if (b.rest || b.value <= 1) continue;
        const y1 = sys.tabBot + (b.value === 2 ? 15 : 7);
        o.push(ln(f.x, y1, f.x, yb, 'stem'));
        if (!inG[f.bi] && b.value >= 8) o.push(flagsPath(f.x, yb, -1, levels(b.value)));
        if (b.dots) o.push(`<circle cx="${r1(f.x + 5)}" cy="${r1(yb - 3)}" r="1.6" class="markf"/>`);
      }
      for (const gr of groups) {
        const gf = gr.map(bi => fs[bi]);
        o.push(beamPaths(gf, q => q.x, -1, yb, 0, gf[0].x));
      }
    }
    const tg = {};
    for (const f of fs) if (f.b.tuplet) (tg[f.b.tuplet.g] = tg[f.b.tuplet.g] || []).push(f);
    for (const gid in tg) {
      const gf = tg[gid];
      const tupN = String((gf[0].b.tuplet && gf[0].b.tuplet.n) || gf.length || 3);
      const x1 = gf[0].x - 5;
      const x2 = gf[gf.length - 1].x + 5;
      const cx = (x1 + x2) / 2;
      const halfGap = Math.max(8, tupN.length * 4.5 + 5);
      if (g.showStd) {
        let y = sys.stdTop - 5;
        gf.forEach(f => {
          if (f.heads) f.heads.forEach(h => (y = Math.min(y, h.y - 11)));
          if (f.stem) y = Math.min(y, f.stem.yEnd - 7);
        });
        if (gf.length > 1 && x2 - x1 > halfGap * 2 + 6) {
          o.push(pth(`M${r1(x1)} ${r1(y + 4)}V${r1(y)}H${r1(cx - halfGap)}`, 'sl'));
          o.push(pth(`M${r1(cx + halfGap)} ${r1(y)}H${r1(x2)}V${r1(y + 4)}`, 'sl'));
        }
        o.push(tx(cx, y + 3.5, tupN, 'tup'));
      }
      if (g.rhythm) {
        const yb = sys.tabBot + 38;
        if (gf.length > 1 && x2 - x1 > halfGap * 2 + 6) {
          o.push(pth(`M${r1(x1)} ${r1(yb - 4)}V${r1(yb)}H${r1(cx - halfGap)}`, 'sl'));
          o.push(pth(`M${r1(cx + halfGap)} ${r1(yb)}H${r1(x2)}V${r1(yb - 4)}`, 'sl'));
        }
        o.push(tx(cx, yb + 3.5, tupN, 'tup'));
      }
    }
  }

  function drawBeat(score, L, f, sys, M, o) {
    const g = L.g, b = f.b, x = f.x;
    if (b.chord) {
      const cw = Math.max(22, b.chord.length * 7.8 + 10);
      const cx = Math.max(M.x + 3, x - 8);
      o.push(`<rect x="${r1(cx)}" y="${r1(sys.top + g.chordBandTop + 1)}" width="${r1(cw)}" height="${r1(g.chordBandH - 2)}" rx="4" class="chord-badge"/>`);
      o.push(tx(cx + 5, sys.top + g.chordY, b.chord, 'chord'));
    }
    if (b.text) {
      const sec = f.bi === 0 ? score.measures[f.mi].section : '';
      const txX = sec ? Math.max(x - 4, M.x + sec.length * 8 + 18) : x - 6;
      o.push(tx(txX, sys.top + g.textY, b.text, 'btext'));
    }
    if (b.rest) {
      let rx = x;
      if (b.full) rx = (M.x + M.pre + M.end) / 2;
      const v = b.full ? 1 : b.ticks != null ? 4 : b.value;
      if (g.showStd) o.push(restGlyph(rx, sys.stdTop + 2 * LS, v, b.dots));
      if (g.rhythm) o.push(restGlyph(rx, (sys.tabTop + sys.tabBot) / 2, v, b.dots));
      return;
    }
    if (g.showStd && f.heads) drawStdNotes(f, sys, o);
    const marks = [];
    for (const n of b.notes) {
      const y = sys.tabTop + (n.s - 1) * TS;
      const lab = fretLabel(n);
      const w = lab.length * 6.6 + 2.5;
      o.push(rc(x - w / 2, y - 5.8, w, 11.6, 'fbg'));
      o.push(tx(x, y + 4.2, lab, 'fret'));
      if (n.bend) drawBend(n, x + (lab.length > 1 ? 3 : 0), y, sys, o);
      if (n.slideIn) {
        const xa = x - w / 2 - 9, xb = x - w / 2 - 1;
        o.push(n.slideIn === 'below' ? ln(xa, y + 4, xb, y - 2, 'lnk') : ln(xa, y - 4, xb, y + 2, 'lnk'));
      }
      if (n.slideOut) {
        const xa = x + w / 2 + 1, xb = x + w / 2 + 9;
        o.push(n.slideOut === 'down' ? ln(xa, y - 2, xb, y + 4, 'lnk') : ln(xa, y + 2, xb, y - 4, 'lnk'));
      }
      if (n.tap && !marks.includes('T')) marks.push('T');
      if (n.harm && n.harm !== 'N') { const t = { A: 'A.H.', P: 'P.H.', T: 'T.H.' }[n.harm]; if (!marks.includes(t)) marks.push(t); }
      if (!g.showStd) {
        if (n.accent === 1 && !marks.includes('acc')) marks.push('acc');
        if (n.accent === 2 && !marks.includes('hacc')) marks.push('hacc');
        if (n.stacc && !marks.includes('stacc')) marks.push('stacc');
      }
    }
    if (b.stroke) marks.push(b.stroke === 'down' ? 'sdown' : 'sup');
    if (b.trem && !g.showStd) marks.push('trem');
    let my = sys.tabTop - 34;
    for (const mk of marks) {
      if (mk === 'sdown') o.push(pth(`M${r1(x - 4)} ${r1(my + 3)}V${r1(my - 4)}H${r1(x + 4)}V${r1(my + 3)}`, 'mark'));
      else if (mk === 'sup') o.push(pth(`M${r1(x - 4)} ${r1(my - 4)}L${r1(x)} ${r1(my + 4)}L${r1(x + 4)} ${r1(my - 4)}`, 'mark'));
      else if (mk === 'acc') o.push(pth(`M${r1(x - 4)} ${r1(my - 3)}L${r1(x + 4)} ${r1(my)}L${r1(x - 4)} ${r1(my + 3)}`, 'mark'));
      else if (mk === 'hacc') o.push(pth(`M${r1(x - 4)} ${r1(my + 3)}L${r1(x)} ${r1(my - 4)}L${r1(x + 4)} ${r1(my + 3)}`, 'mark'));
      else if (mk === 'stacc') o.push(`<circle cx="${r1(x)}" cy="${r1(my)}" r="1.7" class="markf"/>`);
      else if (mk === 'trem') for (let i = 0; i < 3; i++) o.push(ln(x - 4, my + 2 - i * 3.5 + 2, x + 4, my - 1 - i * 3.5 + 2, 'lnk'));
      else o.push(tx(x, my + 4, mk, 'lane', ' text-anchor="middle"'));
      my -= 10;
    }
    const vib = b.notes.find(n => n.vib);
    if (vib) {
      const len = Math.max(16, f.bb.w - 6);
      o.push(pth(zigzag(x - 4, x - 4 + len, sys.tabTop - 16, vib.vib === 'wide' ? 3.2 : 1.7), 'vib'));
    }
    if (b.arp && b.notes.length) {
      const ya = sys.tabTop + (b.notes[0].s - 1) * TS - 6;
      const yb = sys.tabTop + (b.notes[b.notes.length - 1].s - 1) * TS + 6;
      const ax = x - 13;
      let d = `M${r1(ax)} ${r1(ya + 4)}`;
      let i = 0;
      for (let y = ya + 7; y <= yb - 4; y += 3, i++) d += `L${r1(ax + (i % 2 ? 2 : -2))} ${r1(y)}`;
      o.push(pth(d, 'vib'));
      o.push(b.arp === 'up' ? arrowUp(ax, ya - 2) : arrowDown(ax, yb + 2));
    }
  }

  function drawBend(n, x, y, sys, o) {
    const top = Math.min(sys.tabTop - 13, y - 16);
    const relEnd = Math.max(top + 8, y - 4);
    const bx = x + 7;
    const t = n.bend.type;
    const lab = R.bendLabel(n.bend.amt);
    if (t === 'bend' || t === 'bendRelease') {
      o.push(pth(`M${r1(bx)} ${r1(y - 1)}Q${r1(bx + 10)} ${r1(y - 1)} ${r1(bx + 10)} ${r1(top + 5)}`, 'arc'));
      o.push(arrowUp(bx + 10, top));
      o.push(tx(bx + 10, top - 3, lab, 'lbl'));
      if (t === 'bendRelease') {
        o.push(pth(`M${r1(bx + 10)} ${r1(top + 1)}Q${r1(bx + 20)} ${r1(top + 1)} ${r1(bx + 20)} ${r1(relEnd - 4)}`, 'arc'));
        o.push(arrowDown(bx + 20, relEnd));
      }
    } else {
      o.push(ln(bx + 2, y - 6, bx + 2, top + 5, 'arc'));
      o.push(arrowUp(bx + 2, top));
      o.push(tx(bx + 2, top - 3, lab, 'lbl'));
      if (t === 'prebendRelease') {
        o.push(pth(`M${r1(bx + 2)} ${r1(top + 1)}Q${r1(bx + 13)} ${r1(top + 1)} ${r1(bx + 13)} ${r1(relEnd - 4)}`, 'arc'));
        o.push(arrowDown(bx + 13, relEnd));
      }
    }
  }

  function drawStdNotes(f, sys, o) {
    const b = f.b, heads = f.heads, st = f.stem, x = f.x;
    const yp = pos => sys.stdBot - (pos * LS) / 2;
    const hollow = b.value <= 2;
    const led = new Set();
    heads.forEach(h => {
      if (h.pos <= -2) for (let p = -2; p >= h.pos; p -= 2) led.add(p + '|' + h.dx);
      if (h.pos >= 10) for (let p = 10; p <= h.pos; p += 2) led.add(p + '|' + h.dx);
    });
    led.forEach(k => {
      const [p, dx] = k.split('|').map(Number);
      o.push(ln(x + dx - 8, yp(p), x + dx + 8, yp(p), 'ledger'));
    });
    let accCol = 0, lastAccPos = 99;
    const anyRight = heads.some(h => h.dx > 0);
    for (let i = heads.length - 1; i >= 0; i--) {
      const h = heads[i], hx = x + h.dx, y = h.y, n = h.n;
      if (n.dead) {
        o.push(ln(hx - 4, y - 4, hx + 4, y + 4, 'stem'), ln(hx - 4, y + 4, hx + 4, y - 4, 'stem'));
      } else if (n.harm) {
        o.push(`<polygon points="${r1(hx)},${r1(y - 4.5)} ${r1(hx + 5)},${r1(y)} ${r1(hx)},${r1(y + 4.5)} ${r1(hx - 5)},${r1(y)}" class="${hollow ? 'hh' : 'nh'}"/>`);
      } else {
        o.push(`<ellipse cx="${r1(hx)}" cy="${r1(y)}" rx="4.8" ry="3.5" transform="rotate(-20 ${r1(hx)} ${r1(y)})" class="${hollow ? 'hh' : 'nh'}"/>`);
      }
      if (n.ghost) o.push(tx(hx - 9, y + 4, '(', 'ghp'), tx(hx + 9, y + 4, ')', 'ghp'));
      if (h.acc != null) {
        if (lastAccPos - h.pos < 6) accCol++; else accCol = 0;
        lastAccPos = h.pos;
        const ax = x - 13 - accCol * 8 - (h.dx < 0 ? 9 : 0) - (n.ghost ? 5 : 0);
        o.push(tx(ax, y + (h.acc === -1 ? 3 : 5), accPath(h.acc), 'acc'));
      }
      if (b.dots) {
        const dy = h.pos % 2 === 0 ? -LS / 2 : 0;
        o.push(`<circle cx="${r1(x + 9 + (anyRight ? 9 : 0))}" cy="${r1(y + dy)}" r="1.6" class="markf"/>`);
      }
    }
    if (st) {
      o.push(ln(st.x, st.y1, st.x, st.yEnd, 'stem'));
      if (!f.inBeam && b.value >= 8) o.push(flagsPath(st.x, st.yEnd, f.dir, levels(b.value)));
      if (b.trem) {
        const my = (st.y1 + st.yEnd) / 2;
        for (let i = -1; i <= 1; i++) o.push(ln(st.x - 4, my + i * 4 + 2, st.x + 4, my + i * 4 - 2, 'lnk'));
      }
    }
    // 五線譜上にもチョーキング（ベンド）矢印・ラベルを描画
    const bendNote = b.notes.find(n => n.bend);
    if (bendNote && heads.length) {
      const bh = heads.find(h => h.n === bendNote) || heads[heads.length - 1];
      const bx = x + (bh.dx || 0) + 6;
      const by = bh.y;
      const bTop = Math.min(sys.stdTop - 8, by - 14);
      const bLab = R.bendLabel(bendNote.bend.amt);
      const bt = bendNote.bend.type;
      if (bt === 'bend' || bt === 'bendRelease') {
        o.push(pth(`M${r1(bx)} ${r1(by - 1)}Q${r1(bx + 9)} ${r1(by - 1)} ${r1(bx + 9)} ${r1(bTop + 5)}`, 'arc'));
        o.push(arrowUp(bx + 9, bTop));
        o.push(tx(bx + 9, bTop - 2, bLab, 'lbl'));
      } else {
        o.push(ln(bx + 3, by - 4, bx + 3, bTop + 5, 'arc'));
        o.push(arrowUp(bx + 3, bTop));
        o.push(tx(bx + 3, bTop - 2, bLab, 'lbl'));
      }
    }
    const arts = [];
    b.notes.forEach(n => {
      if (n.accent === 1 && !arts.includes('a')) arts.push('a');
      if (n.accent === 2 && !arts.includes('h')) arts.push('h');
      if (n.stacc && !arts.includes('s')) arts.push('s');
    });
    const below = f.dir === 1 && st;
    let ay = below ? heads[0].y + 10 : heads[heads.length - 1].y - 10;
    if (!below) ay = Math.min(ay, sys.stdTop - 6);
    else ay = Math.max(ay, sys.stdBot + 6);
    for (const a of arts) {
      if (a === 'a') o.push(pth(`M${r1(x - 5)} ${r1(ay - 3)}L${r1(x + 5)} ${r1(ay)}L${r1(x - 5)} ${r1(ay + 3)}`, 'mark'));
      else if (a === 'h') o.push(pth(`M${r1(x - 4)} ${r1(ay + 3)}L${r1(x)} ${r1(ay - 4)}L${r1(x + 4)} ${r1(ay + 3)}`, 'mark'));
      else o.push(`<circle cx="${r1(x)}" cy="${r1(ay)}" r="1.7" class="markf"/>`);
      ay += below ? 9 : -9;
    }
  }

  function nextOnString(F, k, s) {
    const nx = F[k + 1];
    if (!nx || nx.b.rest) return null;
    const nn = nx.b.notes.find(q => q.s === s);
    return nn ? { f: nx, n: nn } : null;
  }
  R.nextOnString = nextOnString;

  function findHeadForNote(f, n) {
    if (!f || !f.heads || !f.heads.length) return null;
    return f.heads.find(q => q.n === n) || f.heads[0];
  }

  function drawLinks(score, L, sys, F, o) {
    const g = L.g;
    for (const f of F) {
      if (f.sys !== sys || f.b.rest) continue;

      // 1. 五線譜上のタイ描画（拍内のすべてのタイ付き符頭に対して綺麗に曲線を描画）
      if (g.showStd && f.heads && f.heads.length) {
        const pv = F[f.k - 1];
        const totalHeads = f.heads.length;
        f.heads.forEach((h, hIdx) => {
          const hasTie = h.n.tie || f.b.notes.some(q => q.tie && R.spell(GT.pitch(score, q) + 12, score.key, g.pitchOnly).pos === h.pos);
          if (!hasTie) return;
          // 和音時は下側の音を山なり(下向き)、上側の音を谷なり(上向き)に分けて見やすくする
          const side = totalHeads > 1
            ? (hIdx < Math.ceil(totalHeads / 2) ? 1 : -1)
            : (f.dir === 1 ? 1 : -1);
          let xa, ya;
          if (pv && !pv.b.rest && pv.sys === sys && pv.heads) {
            const ph = pv.heads.find(q => q.pos === h.pos) || findHeadForNote(pv, h.n);
            xa = pv.x + 6;
            ya = (ph ? ph.y : h.y) + side * 4;
          } else {
            xa = sys.xStart + 2;
            ya = h.y + side * 4;
          }
          o.push(slur(xa, ya, f.x - 6, h.y + side * 4, side < 0));
        });
      }

      // 段を跨ぐ場合の五線譜右端の送りタイ描画
      const nxBeat = F[f.k + 1];
      if (g.showStd && f.heads && nxBeat && !nxBeat.b.rest && nxBeat.sys !== sys) {
        const totalHeads = f.heads.length;
        f.heads.forEach((h, hIdx) => {
          const nextHasTie = nxBeat.b.notes.some(q => q.tie && R.spell(GT.pitch(score, q) + 12, score.key, g.pitchOnly).pos === h.pos);
          if (!nextHasTie) return;
          const side = totalHeads > 1 ? (hIdx < Math.ceil(totalHeads / 2) ? 1 : -1) : (f.dir === 1 ? 1 : -1);
          o.push(slur(f.x + 6, h.y + side * 4, sys.xEnd - 2, h.y + side * 4, side < 0));
        });
      }

      // 2. TAB譜上のタイ・ハンマリング・スライド描画（拍内のすべての音に対して描画）
      for (const n of f.b.notes) {
        const y = sys.tabTop + (n.s - 1) * TS;
        if (n.tie) {
          const pv = F[f.k - 1];
          const pn = pv && !pv.b.rest && pv.b.notes.find(q => q.s === n.s);
          const xa = pn && pv.sys === sys ? pv.x + 7 : sys.xStart + 2;
          const xb = f.x - 7;
          if (xb > xa + 2) {
            const mx = (xa + xb) / 2;
            o.push(pth(`M${r1(xa)} ${r1(y + 5)}Q${r1(mx)} ${r1(y + 11)} ${r1(xb)} ${r1(y + 5)}`, 'arc'));
          }
        }
        // 次拍が別段かつタイで繋がっている場合のTAB右端送りタイ
        if (nxBeat && !nxBeat.b.rest && nxBeat.sys !== sys) {
          const nnTied = nxBeat.b.notes.find(q => q.s === n.s && q.tie);
          if (nnTied) {
            const xa = f.x + 7, xb = sys.xEnd - 2, mx = (xa + xb) / 2;
            if (xb > xa + 2) o.push(pth(`M${r1(xa)} ${r1(y + 5)}Q${r1(mx)} ${r1(y + 11)} ${r1(xb)} ${r1(y + 5)}`, 'arc'));
          }
        }
        if (!n.hp && !n.slide) continue;
        const nx = nextOnString(F, f.k, n.s);
        const same = nx && nx.f.sys === sys;
        const x2 = same ? nx.f.x : sys.xEnd + 4;
        if (n.hp) {
          if (!nx) continue;
          const xa = f.x + 4, xb = x2 - 4, mx = (xa + xb) / 2;
          o.push(pth(`M${r1(xa)} ${r1(y - 7)}Q${r1(mx)} ${r1(y - 17)} ${r1(xb)} ${r1(y - 7)}`, 'arc'));
          o.push(tx(mx, y - 14, nx.n.f >= n.f ? 'H' : 'P', 'lbl'));
          if (g.showStd && f.heads) {
            const h1 = findHeadForNote(f, n);
            const h2 = same && nx.f.heads ? findHeadForNote(nx.f, nx.n) : null;
            if (h1) o.push(slur(f.x + 3, h1.y - 6, same && h2 ? nx.f.x - 3 : x2, (h2 ? h2.y : h1.y) - 6, true));
          }
        }
        if (n.slide) {
          if (!nx) { o.push(ln(f.x + 8, y - 2, f.x + 18, y + 4, 'lnk')); continue; }
          const up = nx.n.f > n.f;
          o.push(ln(f.x + 8, y + (up ? 3 : -3), x2 - 8, y + (up ? -3 : 3), 'lnk'));
          if (n.slide === 'legato') {
            const xa = f.x + 4, xb = x2 - 4, mx = (xa + xb) / 2;
            o.push(pth(`M${r1(xa)} ${r1(y - 7)}Q${r1(mx)} ${r1(y - 17)} ${r1(xb)} ${r1(y - 7)}`, 'arc'));
          }
          if (g.showStd && f.heads) {
            const h1 = findHeadForNote(f, n);
            const h2 = same && nx.f.heads ? findHeadForNote(nx.f, nx.n) : null;
            if (h1) o.push(ln(f.x + 8, h1.y, same && h2 ? nx.f.x - 8 : x2, h2 ? h2.y : h1.y + (up ? -4 : 4), 'lnk'));
          }
        }
      }
    }
  }

  function drawRuns(L, sys, F, o) {
    const lanes = [['pm', 'P.M.', sys.tabTop - 24], ['lr', 'let ring', sys.tabTop - 34]];
    for (const [key, label, y] of lanes) {
      let run = [];
      const flush = () => {
        if (!run.length) return;
        const a = run[0], z = run[run.length - 1];
        o.push(tx(a.x - 7, y + 3.5, label, 'lane'));
        const lw = label.length * 5.6;
        const xe = z.x + Math.max(10, z.bb.w - 12);
        if (xe > a.x - 7 + lw + 6) {
          o.push(ln(a.x - 7 + lw + 3, y, xe, y, 'dash'));
          o.push(ln(xe, y - 4, xe, y + 4, 'lnk'));
        }
        run = [];
      };
      for (const f of F) {
        if (f.sys !== sys) continue;
        if (!f.b.rest && f.b[key]) run.push(f);
        else if (!f.b.rest || key === 'pm') flush();
      }
      flush();
    }
  }

  /* ---------- オーバーレイ（カーソル・範囲選択・小節線ハンドル・ホバー・再生位置） ---------- */
  R.cursorX = function (score, L, mi, tick, step) {
    const M = L.ms[mi];
    if (!M) return null;
    const m = score.measures[mi];
    let bi = GT.beatAt(m, tick);
    if (bi < 0) bi = m.beats.length - 1;
    const bb = M.beats[bi], b = m.beats[bi];
    let x = bb.x, w = bb.w;
    if (b.rest && !b.tuplet) {
      x = bb.x + ((tick - bb.s) / bb.t) * bb.w;
      w = (Math.min(step, bb.s + bb.t - tick) / bb.t) * bb.w;
    }
    return { x, w, sys: L.systems[M.sys], bi };
  };

  R.overlay = function (score, L, st) {
    const pages = L.pages.map(() => []);
    const g = L.g;
    const colTop = sys => (g.showStd ? sys.stdTop - 16 : sys.tabTop - 20);
    const colBot = sys => sys.tabBot + (g.rhythm ? 44 : 16);
    for (const s of st.sel || []) {
      const M = L.ms[s.mi]; if (!M) continue;
      const sys = L.systems[M.sys], bb = M.beats[s.bi];
      if (!bb) continue;
      pages[sys.page].push(`<rect x="${r1(bb.x)}" y="${r1(colTop(sys))}" width="${r1(bb.w)}" height="${r1(colBot(sys) - colTop(sys))}" rx="3" class="ov-sel"/>`);
      const nx = bb.x + NX;
      pages[sys.page].push(`<rect x="${r1(nx - 11)}" y="${r1(sys.tabTop - 8)}" width="22" height="${r1(sys.tabBot - sys.tabTop + 16)}" rx="4" class="ov-str-all"/>`);
    }
    if (st.play) {
      const M = L.ms[st.play.mi];
      if (M && M.beats[st.play.bi]) {
        const sys = L.systems[M.sys], bb = M.beats[st.play.bi];
        const nx = bb.x + NX;
        const pw = 22;
        pages[sys.page].push(`<rect x="${r1(nx - pw / 2)}" y="${r1(colTop(sys))}" width="${pw}" height="${r1(colBot(sys) - colTop(sys))}" rx="4" class="ov-play"/>`);
      }
    }
    if (st.cur && !st.play) {
      const c = R.cursorX(score, L, st.cur.mi, st.cur.tick, st.step);
      if (c) {
        const sys = c.sys, P = pages[sys.page];
        P.push(`<rect x="${r1(c.x + 1)}" y="${r1(colTop(sys))}" width="${r1(Math.max(6, c.w - 2))}" height="${r1(colBot(sys) - colTop(sys))}" rx="3" class="ov-cur"/>`);
        if (!st.sel || !st.sel.length) {
          const nx = c.x + NX, sy = sys.tabTop + (st.cur.s - 1) * TS;
          P.push(`<rect x="${r1(nx - 10)}" y="${r1(sy - 7.5)}" width="20" height="15" rx="3" class="ov-str"/>`);
        }
      }
    }
    // 小節線ドラッグハンドル表示
    const barMi = st.barDrag ? st.barDrag.mi : st.barHover;
    if (barMi != null) {
      const M = L.ms[barMi];
      if (M) {
        const sys = L.systems[M.sys], P = pages[sys.page];
        const bx = M.end;
        const yTop = g.showStd ? sys.stdTop - 10 : sys.tabTop - 10;
        const yBot = sys.tabBot + 10;
        const ym = (yTop + yBot) / 2;
        const cls = st.barDrag ? 'ov-bar-handle dragging' : 'ov-bar-handle';
        P.push(`<rect x="${r1(bx - 3.5)}" y="${r1(yTop)}" width="7" height="${r1(yBot - yTop)}" rx="3" class="${cls}"/>`);
        P.push(`<circle cx="${r1(bx)}" cy="${r1(ym - 5)}" r="1.8" class="ov-bar-grip"/><circle cx="${r1(bx)}" cy="${r1(ym)}" r="1.8" class="ov-bar-grip"/><circle cx="${r1(bx)}" cy="${r1(ym + 5)}" r="1.8" class="ov-bar-grip"/>`);
      }
    }
    const hv = st.hover;
    if (hv && st.barHover == null) {
      const c = R.cursorX(score, L, hv.mi, hv.tick, st.step);
      if (c) {
        const sys = c.sys, P = pages[sys.page], nx = c.x + NX;
        if (hv.area === 'chord') {
          const M = L.ms[hv.mi];
          const hw = Math.max(46, Math.min(c.w - 2, 110));
          if (M) {
            P.push(`<rect x="${r1(M.x + 2)}" y="${r1(sys.top + g.chordBandTop)}" width="${r1(Math.max(16, M.w - 4))}" height="${r1(g.chordBandH)}" rx="4" class="chord-lane-bg"/>`);
          }
          P.push(`<rect x="${r1(c.x + 1)}" y="${r1(sys.top + g.chordBandTop)}" width="${r1(hw)}" height="${r1(g.chordBandH)}" rx="4" class="ov-chord-hover"/>`);
          P.push(`<text x="${r1(c.x + 6)}" y="${r1(sys.top + g.chordY)}" class="ov-chord-hint">🎵 2回押してコードネーム入力</text>`);
        } else if (hv.area === 'memo') {
          const M = L.ms[hv.mi];
          if (M) {
            P.push(`<rect x="${r1(M.x + 2)}" y="${r1(sys.top + g.memoTop)}" width="${r1(Math.max(16, M.w - 4))}" height="${r1(g.memoH)}" rx="4" class="ov-memo-hover"/>`);
            P.push(`<text x="${r1(M.x + 8)}" y="${r1(sys.top + g.memoY)}" class="ov-memo-hint">📝 2回押して小節メモを書く</text>`);
          }
        } else if (hv.area === 'std' && hv.add) {
          const dispPos = g.pitchOnly ? (((hv.pos + 2) % 7 + 7) % 7) - 2 : hv.pos;
          const y = sys.stdBot - (dispPos * LS) / 2;
          if (dispPos <= -2) for (let p = -2; p >= dispPos; p -= 2) P.push(`<line x1="${nx - 8}" x2="${nx + 8}" y1="${r1(sys.stdBot - (p * LS) / 2)}" y2="${r1(sys.stdBot - (p * LS) / 2)}" class="ov-gl"/>`);
          if (dispPos >= 10) for (let p = 10; p <= dispPos; p += 2) P.push(`<line x1="${nx - 8}" x2="${nx + 8}" y1="${r1(sys.stdBot - (p * LS) / 2)}" y2="${r1(sys.stdBot - (p * LS) / 2)}" class="ov-gl"/>`);
          P.push(`<ellipse cx="${r1(nx)}" cy="${r1(y)}" rx="4.8" ry="3.5" transform="rotate(-20 ${r1(nx)} ${r1(y)})" class="ov-ghost"/>`);
          if (hv.preview) {
            const ty = sys.tabTop + (hv.preview.s - 1) * TS;
            P.push(`<text x="${r1(nx)}" y="${r1(ty + 4.3)}" class="ov-gtxt">${hv.preview.f}</text>`);
          }
        } else if (hv.area === 'tab') {
          const sy = sys.tabTop + (hv.s - 1) * TS;
          P.push(`<rect x="${r1(nx - 10)}" y="${r1(sy - 7.5)}" width="20" height="15" rx="3" class="ov-hstr"/>`);
        }
      }
    }
    return pages.map(a => a.join(''));
  };

  /* ---------- ヒットテスト（小節線ドラッグ判定 R.hitBarline を追加） ---------- */
  R.hitBarline = function (score, L, page, x, y) {
    const P = L.pages[page];
    if (!P) return null;
    const sys = P.systems.map(i => L.systems[i]).find(s => y >= s.top - 4 && y <= s.bot + 4);
    if (!sys) return null;
    const yMin = (L.g.showStd ? sys.stdTop : sys.tabTop) - 14;
    const yMax = sys.tabBot + 14;
    if (y < yMin || y > yMax) return null;
    for (const mi of sys.mis) {
      const M = L.ms[mi];
      if (Math.abs(x - M.end) <= 7.5) {
        return { mi, sys, x: M.end, w: M.w };
      }
    }
    return null;
  };

  R.snapInRest = (s, t, est, step) => {
    let best = s;
    let c = Math.ceil((s + 1) / step) * step;
    while (c < s + t) { if (c <= est) best = c; else break; c += step; }
    return best;
  };

  R.hit = function (score, L, page, x, y, step) {
    const P = L.pages[page];
    if (!P) return null;
    // 段と段の間の境界（16pxのセパレート帯）は誤判定防止のためニュートラル領域とし、各段の有効範囲内のみヒットさせる
    const sys = P.systems
      .map(i => L.systems[i])
      .find(s => y >= s.top + 4 && y <= s.top + L.g.memoTop + L.g.memoH + 2);
    if (!sys) return null;
    let mi = sys.mis.find(i => x >= L.ms[i].x && x < L.ms[i].end);
    if (mi == null) mi = x < L.ms[sys.mis[0]].x ? sys.mis[0] : sys.mis[sys.mis.length - 1];
    const M = L.ms[mi], m = score.measures[mi];
    let bi = M.beats.findIndex(bb => x < bb.x + bb.w);
    if (bi < 0) bi = M.beats.length - 1;
    const bb = M.beats[bi], b = m.beats[bi];
    let tick = bb.s;
    if (b.rest && !b.tuplet) tick = R.snapInRest(bb.s, bb.t, bb.s + (Math.max(0, x - bb.x) / bb.w) * bb.t, step);

    // 小節上部（コードネーム領域）：五線（またはTAB上端）のすぐ上の帯のみ
    const chordMinY = sys.top + L.g.chordBandTop - 3;
    const chordMaxY = L.g.showStd ? sys.stdTop - 6 : sys.tabTop - 34;
    // 小節下部（メモ領域）：TAB譜リズム符幹のすぐ下の帯のみ
    const memoMinY = sys.top + L.g.memoTop - 2;
    const memoMaxY = sys.top + L.g.memoTop + L.g.memoH + 2;
    let area;
    if (y >= chordMinY && y <= chordMaxY) {
      area = 'chord';
    } else if (y >= memoMinY && y <= memoMaxY) {
      area = 'memo';
    } else if (L.g.showStd && y < (sys.stdBot + sys.tabTop) / 2 - 10) {
      area = 'std';
    } else {
      area = 'tab';
    }
    const res = { mi, bi, tick, area, sys };
    if (area === 'tab') res.s = Math.max(1, Math.min(L.nS, Math.round((y - sys.tabTop) / TS) + 1));
    else if (area === 'std') res.pos = Math.max(-14, Math.min(24, Math.round((sys.stdBot - y) / (LS / 2))));
    return res;
  };
})();
