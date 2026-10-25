/* TabCraft — app.js
 * モードレス操作（Nキー/Esc切替不要）＋小節独立編集＋範囲選択コピペ＋ワンクリック和音＋小節線ドラッグ幅調節コントローラ
 */
(function () {
  'use strict';
  const GT = window.GT;
  const R = GT.R;
  const A = GT.A;

  const STORAGE_KEY = 'tabcraft_autosave_v1';

  const state = {
    score: null,
    L: null,
    view: { mode: 'both', zoom: 1.0, fretboard: false },
    cur: { mi: 0, tick: 0, s: 1 },
    dur: { value: 8, dots: 0, tuplet: false },
    autoAdv: false,
    sel: [],          // 選択された拍の配列 [{ mi, bi }, ...]
    selAnchor: null,  // 範囲選択の起点 { mi, bi }
    dragging: false,  // マウスドラッグによる範囲選択中フラグ
    barHover: null,   // ホバー中の小節線 mi
    barDrag: null,    // ドラッグ中の小節線情報 { mi, page, startX, startW, minW, nextMi, nextStartW, nextMinW }
    hover: null,
    playPos: null,
    clip: null,       // { type: 'beats', beats: [...] }
    undoStack: [],
    redoStack: [],
    digitBuf: '',
    digitTimer: null,
  };
  GT.state = state;

  const $ = id => document.getElementById(id);

  /* ---------- 履歴 (Undo / Redo) ---------- */
  function snapshot() {
    state.lastEditTs = Date.now();
    if (GT.Cloud && GT.Cloud.setActiveUpdatedAt) {
      GT.Cloud.setActiveUpdatedAt(state.lastEditTs);
    }
    state.undoStack.push(
      JSON.stringify({
        score: state.score,
        cur: state.cur,
        dur: state.dur,
      })
    );
    if (state.undoStack.length > 80) state.undoStack.shift();
    state.redoStack = [];
    updateHistoryButtons();
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push(JSON.stringify({ score: state.score, cur: state.cur, dur: state.dur }));
    const prev = JSON.parse(state.undoStack.pop());
    state.score = GT.prepare(prev.score);
    state.cur = prev.cur;
    state.sel = [];
    clampCursor();
    fullRender();
    toast('元に戻しました');
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push(JSON.stringify({ score: state.score, cur: state.cur, dur: state.dur }));
    const next = JSON.parse(state.redoStack.pop());
    state.score = GT.prepare(next.score);
    state.cur = next.cur;
    state.sel = [];
    clampCursor();
    fullRender();
    toast('やり直しました');
  }

  function updateHistoryButtons() {
    const u = $('btn-undo'), r = $('btn-redo');
    if (u) u.disabled = !state.undoStack.length;
    if (r) r.disabled = !state.redoStack.length;
  }

  /* ---------- カーソルと現在拍の取得 ---------- */
  function stepTicks() {
    return GT.durTicks(state.dur.value, state.dur.dots, state.dur.tuplet);
  }

  function clampCursor() {
    const ms = state.score.measures;
    state.cur.mi = Math.max(0, Math.min(ms.length - 1, state.cur.mi));
    state.cur.s = Math.max(1, Math.min(state.score.tuning.length, state.cur.s));
    const m = ms[state.cur.mi];
    const tot = GT.total(m);
    if (state.cur.tick >= tot) state.cur.tick = Math.max(0, GT.starts(m)[m.beats.length - 1] || 0);
    if (state.cur.tick < 0) state.cur.tick = 0;
  }

  function currentBeatInfo() {
    const m = state.score.measures[state.cur.mi];
    let bi = GT.beatAt(m, state.cur.tick);
    if (bi < 0) bi = m.beats.length - 1;
    const starts = GT.starts(m);
    return { m, bi, b: m.beats[bi], start: starts[bi] };
  }

  function currentNote() {
    const { b } = currentBeatInfo();
    if (!b || b.rest) return null;
    return b.notes.find(n => n.s === state.cur.s) || null;
  }

  function syncToolbarFromBeat() {
    const { b } = currentBeatInfo();
    if (b && !b.rest && !b.full && b.ticks == null) {
      state.dur.value = b.value;
      state.dur.dots = b.dots || 0;
      state.dur.tuplet = !!b.tuplet;
    }
    updateToolbarUI();
  }

  /* ---------- 範囲選択 (マウスドラッグ / Shift+クリック / Shift+矢印 / Ctrl+A) ---------- */
  function flatBeatList() {
    const list = [];
    state.score.measures.forEach((m, mi) => {
      m.beats.forEach((b, bi) => list.push({ mi, bi, b }));
    });
    return list;
  }

  function buildRangeSelection(a, z) {
    const all = flatBeatList();
    const ia = all.findIndex(x => x.mi === a.mi && x.bi === a.bi);
    const iz = all.findIndex(x => x.mi === z.mi && x.bi === z.bi);
    if (ia < 0 || iz < 0) return [];
    const lo = Math.min(ia, iz), hi = Math.max(ia, iz);
    return all.slice(lo, hi + 1).map(x => ({ mi: x.mi, bi: x.bi }));
  }

  function clearSelection() {
    state.sel = [];
    state.selAnchor = null;
  }

  function selectMeasureOrAll() {
    const mi = state.cur.mi;
    const m = state.score.measures[mi];
    const curIsWholeMeasure =
      state.sel.length === m.beats.length && state.sel.every((s, idx) => s.mi === mi && s.bi === idx);
    if (!curIsWholeMeasure) {
      state.sel = m.beats.map((_, bi) => ({ mi, bi }));
      state.selAnchor = { mi, bi: 0 };
      toast(`${mi + 1}小節目の全拍を選択しました（もう一度 Ctrl+A で曲全体を選択）`);
    } else {
      state.sel = flatBeatList().map(x => ({ mi: x.mi, bi: x.bi }));
      state.selAnchor = { mi: 0, bi: 0 };
      toast(`スコア全体（${state.sel.length}拍）を選択しました`);
    }
    renderOverlayOnly();
  }

  /* ---------- 範囲コピー・切り取り・貼り付け（小節独立・他小節崩壊なし） ---------- */
  function getTargetSelectionOrCurrent() {
    if (state.sel && state.sel.length) return state.sel;
    const { bi } = currentBeatInfo();
    return [{ mi: state.cur.mi, bi }];
  }

  function copySelection() {
    const targets = getTargetSelectionOrCurrent();
    const beats = targets
      .map(t => {
        const m = state.score.measures[t.mi];
        return m && m.beats[t.bi] ? GT.clone(m.beats[t.bi]) : null;
      })
      .filter(Boolean);
    if (!beats.length) return;
    state.clip = { type: 'beats', beats };
    toast(
      targets.length > 1
        ? `選択範囲（${beats.length}拍）をコピーしました`
        : `現在の拍をコピーしました（ドラッグやShift+矢印で範囲選択も可）`
    );
  }

  function cutSelection() {
    const targets = getTargetSelectionOrCurrent();
    copySelection();
    snapshot();
    targets.forEach(t => {
      const m = state.score.measures[t.mi];
      if (m && m.beats[t.bi]) {
        m.beats[t.bi].rest = true;
        m.beats[t.bi].notes = [];
        delete m.beats[t.bi].chord;
        delete m.beats[t.bi].text;
      }
    });
    const touched = new Set(targets.map(t => t.mi));
    touched.forEach(mi => GT.normalize(state.score.measures[mi]));
    fullRender();
    toast(`選択範囲（${targets.length}拍）を切り取りました`);
  }

  function pasteAtCursor() {
    if (!state.clip || !state.clip.beats || !state.clip.beats.length) {
      toast('コピーされたデータがありません（先に Ctrl+C でコピーしてください）');
      return;
    }
    snapshot();
    let mi = state.cur.mi;
    let tick = state.cur.tick;
    const queue = state.clip.beats.map(b => {
      const cb = GT.clone(b);
      cb.id = GT.uid();
      if (cb.full) {
        delete cb.full;
        delete cb.ticks;
        cb.value = 1;
      }
      return cb;
    });

    let idx = 0;
    while (idx < queue.length) {
      if (mi >= state.score.measures.length) {
        const prevTs = state.score.measures[state.score.measures.length - 1].ts;
        state.score.measures.push(GT.newMeasure(prevTs));
      }
      const m = state.score.measures[mi];
      const cap = GT.cap(m);
      const batch = [];
      let curTick = tick;
      while (idx < queue.length) {
        const b = queue[idx];
        const bt = GT.beatTicks(b);
        if (curTick + bt <= cap || batch.length === 0) {
          if (curTick + bt > cap) {
            const fit = GT.fitDuration(cap - curTick, b.value, b.dots);
            if (fit) {
              b.value = fit.value;
              b.dots = fit.dots;
            }
          }
          batch.push(b);
          curTick += GT.beatTicks(b);
          idx++;
          if (curTick >= cap) break;
        } else {
          break;
        }
      }
      GT.writeBeatsAt(m, tick, batch);
      mi++;
      tick = 0;
    }
    fullRender();
    toast(`${queue.length}拍を貼り付けました`);
  }

  /* ---------- ノート入力・和音即入力（小節末超過時は自動で次小節へ全音タイ接続） ---------- */
  function placeFret(fret, stringNum, advanceAfter) {
    clearDigitTimer();
    snapshot();
    clearSelection();
    const s = stringNum != null ? stringNum : state.cur.s;
    state.cur.s = s;
    const mi = state.cur.mi;
    const m = state.score.measures[mi];
    const info = currentBeatInfo();
    const b = info.b;

    if ((!b.rest || b.tuplet) && info.start === state.cur.tick) {
      const n = GT.setNote(b, s, fret);
      GT.normalize(m);
      GT.syncTiedChain(state.score, mi, info.bi);
      A.pluck(GT.pitch(state.score, n), 0.45, { fret });
    } else {
      const cap = GT.cap(m);
      const restEnd = GT.restRunEnd(m, info.bi);
      const avail = restEnd - state.cur.tick;
      const wantTicks = GT.durTicks(state.dur.value, state.dur.dots);
      const nb = GT.newBeat({
        value: state.dur.value,
        dots: state.dur.dots,
        rest: false,
        notes: [{ s, f: fret }],
      });
      if (b.chord && info.start === state.cur.tick) nb.chord = b.chord;
      if (b.text && info.start === state.cur.tick) nb.text = b.text;

      // 小節末までの残りスペースを超過する場合は、タイを使って次小節へ自動で繋ぐ
      if (restEnd >= cap && state.cur.tick + wantTicks > cap) {
        GT.writeBeatWithOverflowTie(state.score, mi, state.cur.tick, nb, wantTicks);
        toast('小節末を超過した分を次の小節へタイで繋ぎました');
      } else {
        const fit = GT.fitDuration(avail, state.dur.value, state.dur.dots) || { value: state.dur.value, dots: 0 };
        nb.value = fit.value;
        nb.dots = fit.dots;
        GT.writeBeatsAt(m, state.cur.tick, [nb]);
      }
      A.pluck(GT.pitch(state.score, { s, f: fret }), 0.45, { fret });
    }

    if (advanceAfter || state.autoAdv) moveCursorHoriz(1, true);
    fullRender();
  }

  /** ワンクリック和音挿入: コード名と押さえ方（全弦のフレット）をカーソル位置に即配置（小節末超過時は全音タイで次小節へ接続） */
  function insertChordPreset(chordObj, advanceAfter) {
    if (!chordObj) return;
    clearDigitTimer();
    snapshot();
    clearSelection();
    const mi = state.cur.mi;
    const m = state.score.measures[mi];
    const info = currentBeatInfo();
    const notes = [];
    chordObj.frets.forEach((f, idx) => {
      if (f >= 0 && idx < state.score.tuning.length) {
        notes.push({ s: idx + 1, f });
      }
    });
    const cap = GT.cap(m);
    if (info.b && info.b.tuplet && info.start === state.cur.tick) {
      info.b.rest = false;
      info.b.notes = notes;
      info.b.chord = chordObj.name;
      GT.normalize(m);
      toast(`和音「${chordObj.name}」を連符拍に入力しました`);
      A.previewBeat(state.score, info.b);
      if (advanceAfter) moveCursorHoriz(1, true);
      fullRender();
      return;
    }
    const restEnd = info.b.rest ? GT.restRunEnd(m, info.bi) : info.start + GT.beatTicks(info.b);
    const allRestAfter = m.beats.slice(info.bi + 1).every(x => x.rest && !x.tuplet);
    const avail = restEnd - state.cur.tick;
    const wantTicks = GT.durTicks(state.dur.value, state.dur.dots);

    const nb = GT.newBeat({
      value: state.dur.value,
      dots: state.dur.dots,
      rest: false,
      notes,
      chord: chordObj.name,
    });
    if (info.b.text) nb.text = info.b.text;

    if ((restEnd >= cap || allRestAfter) && state.cur.tick + wantTicks > cap) {
      GT.clearAutoTiedAfter(state.score, mi, info.bi);
      GT.writeBeatWithOverflowTie(state.score, mi, state.cur.tick, nb, wantTicks);
      toast(`和音「${chordObj.name}」を入力し、小節超過分を全音タイで次の小節へ繋ぎました`);
    } else {
      const fit = GT.fitDuration(avail, state.dur.value, state.dur.dots) || { value: state.dur.value, dots: 0 };
      nb.value = fit.value;
      nb.dots = fit.dots;
      GT.writeBeatsAt(m, state.cur.tick, [nb]);
      toast(`和音「${chordObj.name}」を入力しました`);
    }
    A.previewBeat(state.score, nb);
    if (advanceAfter) moveCursorHoriz(1, true);
    fullRender();
  }

  /** パワーコード一発生成 (Wキー / ボタン): 現在のルート音に5度(+2F)とオクターブ(+2F)を即追加 */
  function addPowerChordToCurrentBeat() {
    const { bi, b } = currentBeatInfo();
    if (!b || b.rest || !b.notes.length) {
      toast('先にルート音（例: 6弦3フレットなど）を1つ入力してください');
      return;
    }
    snapshot();
    const sorted = b.notes.slice().sort((a, z) => z.s - a.s);
    const root = b.notes.find(n => n.s === state.cur.s) || sorted[0];
    const sRoot = root.s;
    const fRoot = root.f;
    if (sRoot <= 1) {
      toast('1弦単音からは上にパワーコードを重ねられません（6〜2弦で実行してください）');
      return;
    }
    const fifthStr = sRoot - 1;
    const fifthFret = Math.min(GT.MAX_FRET, fRoot + (sRoot === 3 ? 3 : 2));
    GT.setNote(b, fifthStr, fifthFret);
    if (sRoot - 2 >= 1) {
      const octStr = sRoot - 2;
      const octFret = Math.min(GT.MAX_FRET, fRoot + (sRoot === 3 || sRoot === 4 ? 3 : 2));
      GT.setNote(b, octStr, octFret);
    }
    GT.syncTiedChain(state.score, state.cur.mi, bi);
    A.previewBeat(state.score, b);
    fullRender();
    toast('パワーコード（5度＋オクターブ）を重ねました');
  }

  /** 2桁フレット入力対応 ('1' → '2' で 12フレット) */
  function handleDigitKey(d) {
    if (state.digitTimer) {
      clearTimeout(state.digitTimer);
      state.digitTimer = null;
      const two = parseInt(state.digitBuf + d, 10);
      state.digitBuf = '';
      if (two <= GT.MAX_FRET) {
        if (state.undoStack.length) {
          const prev = JSON.parse(state.undoStack.pop());
          state.score = GT.prepare(prev.score);
          state.cur = prev.cur;
        }
        placeFret(two, state.cur.s, state.autoAdv);
        return;
      }
    }
    const one = parseInt(d, 10);
    placeFret(one, state.cur.s, false);
    if (one >= 1 && one <= 2) {
      state.digitBuf = d;
      state.digitTimer = setTimeout(() => {
        state.digitBuf = '';
        state.digitTimer = null;
        if (state.autoAdv) {
          moveCursorHoriz(1, true);
          renderOverlayOnly();
        }
      }, 420);
    } else if (state.autoAdv) {
      moveCursorHoriz(1, true);
      renderOverlayOnly();
    }
  }

  function clearDigitTimer() {
    if (state.digitTimer) {
      clearTimeout(state.digitTimer);
      state.digitTimer = null;
      state.digitBuf = '';
    }
  }

  function findBestStringFret(midiPitch, m, tick) {
    const tuning = state.score.tuning;
    const capo = state.score.capo || 0;
    const bi = GT.beatAt(m, tick);
    const b = bi >= 0 ? m.beats[bi] : null;
    const usedStrings = new Set(b && !b.rest ? b.notes.map(n => n.s) : []);

    const pitchOnly = state.view.mode !== 'both_oct';
    const targetPc = ((midiPitch % 12) + 12) % 12;

    let best = null;
    let bestScore = 9999;
    for (let s = 1; s <= tuning.length; s++) {
      if (pitchOnly) {
        for (let f = 0; f <= 12; f++) {
          const p = tuning[s - 1] + capo + f;
          if (((p % 12) + 12) % 12 !== targetPc) continue;
          let penalty = f * 1.3 + Math.abs(s - state.cur.s) * 1.1;
          if (usedStrings.has(s)) penalty += 60;
          if (penalty < bestScore) {
            bestScore = penalty;
            best = { s, f };
          }
        }
      } else {
        const f = midiPitch - (tuning[s - 1] + capo);
        if (f < 0 || f > GT.MAX_FRET) continue;
        let penalty = f * 1.2 + Math.abs(s - state.cur.s) * 1.5;
        if (usedStrings.has(s)) penalty += 60;
        if (penalty < bestScore) {
          bestScore = penalty;
          best = { s, f };
        }
      }
    }
    return best;
  }

  /* ---------- 音価・休符・削除操作（小節末超過時はタイで次小節へ自動接続） ---------- */
  function setDurationValue(val) {
    clearDigitTimer();
    state.dur.value = val;
    if (state.sel && state.sel.length > 1) {
      snapshot();
      const touched = new Set();
      state.sel.forEach(s => {
        const sm = state.score.measures[s.mi];
        const sb = sm?.beats[s.bi];
        if (sb) {
          sb.value = val;
          sb.dots = state.dur.dots;
          touched.add(s.mi);
        }
      });
      touched.forEach(mi => GT.normalize(state.score.measures[mi]));
      fullRender();
      toast(`選択した${state.sel.length}拍の音価を一括変更しました`);
      return;
    }
    const { m, bi, b } = currentBeatInfo();
    if (b && !b.rest) {
      snapshot();
      const res = GT.setBeatDurationWithTie(state.score, state.cur.mi, bi, val, state.dur.dots);
      const st = GT.starts(m);
      state.cur.tick = st[Math.min(bi, m.beats.length - 1)] || 0;
      fullRender();
      if (res && res.overflowed) {
        toast('小節末を超過した分を次の小節へ全音タイで繋ぎました');
      }
    } else {
      updateToolbarUI();
      renderOverlayOnly();
    }
  }

  function toggleDot() {
    clearDigitTimer();
    state.dur.dots = state.dur.dots ? 0 : 1;
    if (state.sel && state.sel.length > 1) {
      snapshot();
      const touched = new Set();
      state.sel.forEach(s => {
        const sm = state.score.measures[s.mi];
        const sb = sm?.beats[s.bi];
        if (sb) {
          sb.dots = state.dur.dots;
          touched.add(s.mi);
        }
      });
      touched.forEach(mi => GT.normalize(state.score.measures[mi]));
      fullRender();
      return;
    }
    const { bi, b } = currentBeatInfo();
    if (b && !b.rest) {
      snapshot();
      const res = GT.setBeatDurationWithTie(state.score, state.cur.mi, bi, b.value, state.dur.dots);
      fullRender();
      if (res && res.overflowed) {
        toast('小節末を超過した分を次の小節へ全音タイで繋ぎました');
      }
    } else {
      updateToolbarUI();
      renderOverlayOnly();
    }
  }

  function closeTupletPopover() {
    const pop = $('tuplet-popover');
    if (pop) pop.classList.add('hidden');
  }

  function applyTupletWithSpec(n, beats) {
    clearDigitTimer();
    const count = Math.max(2, Math.min(24, parseInt(n, 10) || 3));
    const beatSpan = Math.max(0.125, Math.min(16, parseFloat(beats) || 1));
    const spanTicks = Math.round(beatSpan * 480);
    const { m, bi } = currentBeatInfo();
    snapshot();
    const res = GT.applyTuplet(m, bi, {
      n: count,
      spanTicks,
      tick: state.cur.tick,
      strictSpan: true,
      toggleIfSame: true,
    });
    closeTupletPopover();
    if (res.status === 'overflow') {
      toast(`⚠ この位置から小節末までの残り拍数（残り ${res.maxBeats || 0} 拍分）を超えています`);
      fullRender();
      return;
    }
    if (res.status === 'off') {
      state.cur.tick = res.startTick || 0;
      fullRender();
      toast('連符を解除して通常の音符・休符に戻しました');
      return;
    }
    if (res.status === 'bad') {
      toast('この位置では指定された連符を作成できません');
      fullRender();
      return;
    }
    state.cur.tick = res.startTick != null ? res.startTick : state.cur.tick;
    fullRender();
    const beatDesc = beatSpan === 1 ? '1拍' : beatSpan === 0.5 ? '0.5拍(8分音符分)' : `${beatSpan}拍分`;
    toast(`🎶 ${beatDesc}に ${count} 個詰め込む連符（${count}連符）を作成しました（数字キーや指板で音を入力できます）`);
  }

  function clearTupletAtCursor() {
    clearDigitTimer();
    const { m, bi, b } = currentBeatInfo();
    if (!b || !b.tuplet) {
      closeTupletPopover();
      return;
    }
    snapshot();
    const cleared = GT.clearTupletAt(m, bi);
    if (cleared) state.cur.tick = cleared.startTick || 0;
    closeTupletPopover();
    fullRender();
    toast('連符を解除して通常の音符・休符に戻しました');
  }

  function toggleTupletAction() {
    clearDigitTimer();
    const pop = $('tuplet-popover');
    const btn = $('btn-tuplet');
    if (!pop || !btn) return;
    if (!pop.classList.contains('hidden')) {
      closeTupletPopover();
      return;
    }

    const { b } = currentBeatInfo();
    const hasTup = !!(b && b.tuplet);
    const clearRow = $('tup-clear-row');
    if (clearRow) clearRow.classList.toggle('hidden', !hasTup);
    const clearBtn = $('btn-tup-clear');
    if (clearBtn && hasTup) {
      clearBtn.textContent = `✕ 現在の連符（${GT.tupletLabel(b.tuplet)}）を解除して通常の音符に戻す`;
    }

    const curN = hasTup ? b.tuplet.n || 3 : 0;
    const curBeats = hasTup ? b.tuplet.beats || Math.round(((b.tuplet.spanTicks || 480) / 480) * 100) / 100 : 0;
    pop.querySelectorAll('.tup-preset-btn').forEach(pbtn => {
      const pn = parseInt(pbtn.getAttribute('data-tup-n'), 10);
      const pb = parseFloat(pbtn.getAttribute('data-tup-beats'));
      pbtn.classList.toggle('active', hasTup && pn === curN && Math.abs(pb - curBeats) < 0.02);
    });

    if (hasTup) {
      const numInp = $('tup-custom-beats-num');
      const cntInp = $('tup-custom-count');
      const selEl = $('tup-custom-beats-sel');
      if (numInp) numInp.value = String(curBeats || 1);
      if (cntInp) cntInp.value = String(curN || 3);
      if (selEl) {
        const matchOpt = Array.from(selEl.options).find(o => Math.abs(parseFloat(o.value) - curBeats) < 0.01);
        selEl.value = matchOpt ? matchOpt.value : 'custom';
      }
    }

    pop.classList.remove('hidden');
    const rect = btn.getBoundingClientRect();
    const popW = pop.offsetWidth || 360;
    const popH = pop.offsetHeight || 290;
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, rect.left));
    const top = rect.bottom + 6 + popH > window.innerHeight ? Math.max(8, rect.top - popH - 6) : rect.bottom + 6;
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function turnIntoRest() {
    clearDigitTimer();
    if (state.sel && state.sel.length >= 1) {
      deleteAtCursor(false);
      return;
    }
    const { m, bi, b } = currentBeatInfo();
    if (!b.rest) {
      snapshot();
      GT.clearAutoTiedAfter(state.score, state.cur.mi, bi);
      b.rest = true;
      b.notes = [];
      GT.normalize(m);
      fullRender();
    } else {
      moveCursorHoriz(1, false);
      renderOverlayOnly();
    }
  }

  function deleteAtCursor(shiftBeat) {
    clearDigitTimer();
    // ダブルクリックによる1拍全6弦選択 (state.sel.length === 1) または範囲選択 (state.sel.length > 1) の一括削除
    if (state.sel && state.sel.length >= 1) {
      const count = state.sel.length;
      snapshot();
      if (shiftBeat && count === 1) {
        const s0 = state.sel[0];
        const m0 = state.score.measures[s0.mi];
        if (m0) {
          GT.clearAutoTiedAfter(state.score, s0.mi, s0.bi);
          GT.deleteBeat(m0, s0.bi);
          const st = GT.starts(m0);
          state.cur.mi = s0.mi;
          state.cur.tick = st[Math.min(s0.bi, m0.beats.length - 1)] || 0;
        }
        clearSelection();
        fullRender();
        toast('選択した拍（全6弦）を削除し、小節内で詰めました');
        return;
      }
      const touched = new Set();
      state.sel.forEach(s => {
        const m = state.score.measures[s.mi];
        if (m && m.beats[s.bi]) {
          GT.clearAutoTiedAfter(state.score, s.mi, s.bi);
          m.beats[s.bi].rest = true;
          m.beats[s.bi].notes = [];
          delete m.beats[s.bi].chord;
          touched.add(s.mi);
        }
      });
      touched.forEach(mi => GT.normalize(state.score.measures[mi]));
      clearSelection();
      fullRender();
      toast(count === 1 ? 'この拍の6弦すべての音を一括削除しました' : `選択範囲（${count}拍・全6弦）の音符を一括削除しました`);
      return;
    }

    const { m, bi, b } = currentBeatInfo();
    snapshot();
    if (shiftBeat) {
      GT.clearAutoTiedAfter(state.score, state.cur.mi, bi);
      GT.deleteBeat(m, bi);
      const st = GT.starts(m);
      state.cur.tick = st[Math.min(bi, m.beats.length - 1)] || 0;
      fullRender();
      toast('拍を削除し、小節内で詰めました');
      return;
    }
    if (!b.rest) {
      const idx = b.notes.findIndex(n => n.s === state.cur.s);
      if (idx >= 0) {
        b.notes.splice(idx, 1);
        if (!b.notes.length) {
          GT.clearAutoTiedAfter(state.score, state.cur.mi, bi);
          b.rest = true;
        } else {
          GT.syncTiedChain(state.score, state.cur.mi, bi);
        }
      } else {
        GT.clearAutoTiedAfter(state.score, state.cur.mi, bi);
        b.rest = true;
        b.notes = [];
      }
      GT.normalize(m);
      fullRender();
    }
  }

  /* ---------- ギター奏法の切り替え（ダブルクリック全6弦選択・範囲選択時は全弦へ一括適用） ---------- */
  function applyNoteTech(fn, emptyMsg, opts) {
    const forwardLinkKey = opts && opts.forwardLink; // 'hp' | 'slide'
    if (state.sel && state.sel.length >= 1) {
      // 2拍以上を選択してハンマリング/プリングやスライドを設定する場合は、
      // 選択された拍同士の間だけ（1拍目→2拍目…）を繋ぎ、最後の選択拍とその次の拍の間には設定しない
      const isMultiLink = forwardLinkKey && state.sel.length > 1;
      const targetSels = isMultiLink ? state.sel.slice(0, -1) : state.sel;
      const tailSel = isMultiLink ? state.sel[state.sel.length - 1] : null;

      let hasNotes = false;
      let refClone = null;
      targetSels.forEach(s => {
        const b = state.score.measures[s.mi]?.beats[s.bi];
        if (b && !b.rest && b.notes.length) {
          hasNotes = true;
          if (!refClone) {
            refClone = GT.clone(b.notes[0]);
            fn(refClone, b);
          }
        }
      });
      if (!hasNotes) {
        toast(emptyMsg || '選択した拍に音符がありません');
        return;
      }
      snapshot();
      targetSels.forEach((s, idx) => {
        const b = state.score.measures[s.mi]?.beats[s.bi];
        if (!b || b.rest || !b.notes.length) return;
        const nextSel = isMultiLink ? state.sel[idx + 1] : null;
        const nextBeat = nextSel ? state.score.measures[nextSel.mi]?.beats[nextSel.bi] : null;
        const nextStrings =
          nextBeat && !nextBeat.rest && nextBeat.notes.length
            ? new Set(nextBeat.notes.map(x => x.s))
            : null;
        const hasCommonString = nextStrings && b.notes.some(x => nextStrings.has(x.s));

        b.notes.forEach(n => {
          if (isMultiLink && hasCommonString && !nextStrings.has(n.s)) {
            if (forwardLinkKey === 'hp') n.hp = false;
            else if (forwardLinkKey === 'slide') n.slide = null;
            return;
          }
          fn(n, b);
          // 最初のノートと同じトグル結果に揃えて和音内の全弦を統一する
          if (refClone) {
            ['hp', 'slide', 'slideIn', 'slideOut', 'vib', 'tap', 'dead', 'ghost', 'harm', 'accent', 'stacc'].forEach(k => {
              if (refClone[k] !== undefined) n[k] = refClone[k];
            });
          }
        });
      });

      // 複数拍選択時の末尾拍は、その次の非選択拍へ意図せず繋がらないようリンク属性をクリアする
      if (tailSel) {
        const tb = state.score.measures[tailSel.mi]?.beats[tailSel.bi];
        if (tb && !tb.rest && tb.notes.length) {
          tb.notes.forEach(n => {
            if (forwardLinkKey === 'hp') n.hp = false;
            else if (forwardLinkKey === 'slide') n.slide = null;
          });
        }
      }

      const firstBeat = state.score.measures[state.sel[0].mi]?.beats[state.sel[0].bi];
      if (firstBeat && !firstBeat.rest) A.previewBeat(state.score, firstBeat);
      fullRender();
      return;
    }
    const { b } = currentBeatInfo();
    if (!b || b.rest || !b.notes.length) {
      toast(emptyMsg || '先に音符を入力してください');
      return;
    }
    snapshot();
    let target = b.notes.find(n => n.s === state.cur.s) || b.notes[0];
    fn(target, b);
    A.previewBeat(state.score, b);
    fullRender();
  }

  function applyBeatTech(fn) {
    if (state.sel && state.sel.length >= 1) {
      snapshot();
      state.sel.forEach(s => {
        const b = state.score.measures[s.mi]?.beats[s.bi];
        if (b && !b.rest) fn(b);
      });
      fullRender();
      return;
    }
    const { b } = currentBeatInfo();
    if (!b || b.rest) {
      toast('先に音符を入力してください');
      return;
    }
    snapshot();
    fn(b);
    A.previewBeat(state.score, b);
    fullRender();
  }

  const TECH_ACTIONS = {
    hp: () => applyNoteTech(n => { n.hp = !n.hp; }, null, { forwardLink: 'hp' }),
    slideLegato: () => applyNoteTech(n => { n.slide = n.slide === 'legato' ? null : 'legato'; }, null, { forwardLink: 'slide' }),
    slideShift: () => applyNoteTech(n => { n.slide = n.slide === 'shift' ? null : 'shift'; }, null, { forwardLink: 'slide' }),
    slideInBelow: () => applyNoteTech(n => { n.slideIn = n.slideIn === 'below' ? null : 'below'; }),
    slideInAbove: () => applyNoteTech(n => { n.slideIn = n.slideIn === 'above' ? null : 'above'; }),
    slideOutDown: () => applyNoteTech(n => { n.slideOut = n.slideOut === 'down' ? null : 'down'; }),
    slideOutUp: () => applyNoteTech(n => { n.slideOut = n.slideOut === 'up' ? null : 'up'; }),
    vib: () => applyNoteTech(n => { n.vib = n.vib === 'normal' ? null : 'normal'; }),
    wideVib: () => applyNoteTech(n => { n.vib = n.vib === 'wide' ? null : 'wide'; }),
    tap: () => applyNoteTech(n => { n.tap = !n.tap; }),
    dead: () => {
      if (state.sel && state.sel.length >= 1) {
        applyNoteTech(n => { n.dead = !n.dead; });
        return;
      }
      const { b } = currentBeatInfo();
      snapshot();
      if (b.rest) {
        placeFret(0, state.cur.s, false);
        const nb = currentBeatInfo().b;
        const nn = nb.notes.find(x => x.s === state.cur.s);
        if (nn) nn.dead = true;
        fullRender();
      } else {
        let n = b.notes.find(x => x.s === state.cur.s) || b.notes[0];
        n.dead = !n.dead;
        fullRender();
      }
    },
    ghost: () => applyNoteTech(n => { n.ghost = !n.ghost; }),
    harmN: () => applyNoteTech(n => { n.harm = n.harm === 'N' ? null : 'N'; }),
    harmA: () => applyNoteTech(n => { n.harm = n.harm === 'A' ? null : 'A'; }),
    harmP: () => applyNoteTech(n => { n.harm = n.harm === 'P' ? null : 'P'; }),
    tie: () => {
      if (state.sel && state.sel.length >= 1) {
        snapshot();
        if (state.sel.length > 1) {
          // 2拍以上を選択してタイを押した場合は、選択範囲内の2拍目以降に tie を設定して選択拍間のみを繋ぐ
          const linkTargets = state.sel.slice(1);
          const allLinked = linkTargets.every(s => {
            const sb = state.score.measures[s.mi]?.beats[s.bi];
            return !sb || sb.rest || sb.notes.every(x => !!x.tie);
          });
          const nextVal = !allLinked;
          const firstB = state.score.measures[state.sel[0].mi]?.beats[state.sel[0].bi];
          if (firstB && !firstB.rest) GT.setAllNotesTie(firstB, false);
          linkTargets.forEach(s => {
            const sb = state.score.measures[s.mi]?.beats[s.bi];
            if (sb && !sb.rest) GT.setAllNotesTie(sb, nextVal);
          });
          fullRender();
          toast(nextVal ? '選択した拍の間をタイで繋ぎました' : '選択した拍のタイを解除しました');
          return;
        }
        const firstBeat = state.score.measures[state.sel[0].mi]?.beats[state.sel[0].bi];
        const nextVal = !(firstBeat && !firstBeat.rest && firstBeat.notes.every(x => !!x.tie));
        state.sel.forEach(s => {
          const sb = state.score.measures[s.mi]?.beats[s.bi];
          if (sb && !sb.rest) GT.setAllNotesTie(sb, nextVal);
        });
        fullRender();
        toast(nextVal ? '選択した拍のすべての音にタイを設定しました' : '選択した拍のすべての音のタイを解除しました');
        return;
      }
      const { m, bi, b } = currentBeatInfo();
      snapshot();
      if (!b.rest && b.notes.length) {
        const allTied = b.notes.every(x => !!x.tie);
        GT.setAllNotesTie(b, !allTied);
        if (allTied) delete b.autoTied;
        fullRender();
        toast(!allTied ? 'この拍のすべての音にタイを設定しました' : 'この拍のすべての音のタイを解除しました');
        return;
      }
      // 休符の上でタイを押した場合は、直前の拍のすべての音をコピーして全音にタイを付ける
      let prevBeat = bi > 0 ? m.beats[bi - 1] : state.cur.mi > 0 ? state.score.measures[state.cur.mi - 1].beats.slice(-1)[0] : null;
      if (prevBeat && !prevBeat.rest && prevBeat.notes.length) {
        const cap = GT.cap(m);
        const restEnd = GT.restRunEnd(m, bi);
        const avail = restEnd - state.cur.tick;
        const wantTicks = GT.durTicks(state.dur.value, state.dur.dots);
        const tiedBeat = GT.makeTiedBeat(prevBeat, { value: state.dur.value, dots: state.dur.dots });
        delete tiedBeat.autoTied;
        if (restEnd >= cap && state.cur.tick + wantTicks > cap) {
          GT.writeBeatWithOverflowTie(state.score, state.cur.mi, state.cur.tick, tiedBeat, wantTicks);
        } else {
          const fit = GT.fitDuration(avail, state.dur.value, state.dur.dots) || { value: state.dur.value, dots: 0 };
          tiedBeat.value = fit.value;
          tiedBeat.dots = fit.dots;
          GT.writeBeatsAt(m, state.cur.tick, [tiedBeat]);
        }
        fullRender();
        toast('前の拍のすべての音をタイで繋ぎました');
      } else {
        toast('前の拍に繋げる音符がありません');
      }
    },
    pm: () => applyBeatTech(b => { b.pm = !b.pm; }),
    lr: () => applyBeatTech(b => { b.lr = !b.lr; }),
    accent: () => applyNoteTech(n => { n.accent = n.accent === 1 ? 0 : 1; }),
    haccent: () => applyNoteTech(n => { n.accent = n.accent === 2 ? 0 : 2; }),
    stacc: () => applyNoteTech(n => { n.stacc = !n.stacc; }),
    strokeDown: () => applyBeatTech(b => { b.stroke = b.stroke === 'down' ? null : 'down'; }),
    strokeUp: () => applyBeatTech(b => { b.stroke = b.stroke === 'up' ? null : 'up'; }),
    arpUp: () => applyBeatTech(b => { b.arp = b.arp === 'up' ? null : 'up'; }),
    arpDown: () => applyBeatTech(b => { b.arp = b.arp === 'down' ? null : 'down'; }),
    trem: () => applyBeatTech(b => { b.trem = !b.trem; }),
  };

  /* ---------- カーソル移動 ---------- */
  function moveCursorHoriz(dir, allowExtendInRest, extendSelection) {
    clearDigitTimer();
    const prevInfo = currentBeatInfo();
    if (extendSelection && !state.selAnchor) {
      state.selAnchor = { mi: state.cur.mi, bi: prevInfo.bi };
    } else if (!extendSelection) {
      clearSelection();
    }

    const ms = state.score.measures;
    const m = ms[state.cur.mi];
    const starts = GT.starts(m);
    const bi = prevInfo.bi;
    const b = m.beats[bi];
    const step = stepTicks();

    if (dir > 0) {
      if (b && b.rest && !b.tuplet && allowExtendInRest && !extendSelection) {
        const nextTick = state.cur.tick + step;
        const bEnd = starts[bi] + GT.beatTicks(b);
        if (nextTick < bEnd) {
          state.cur.tick = nextTick;
          return;
        }
      }
      if (bi + 1 < m.beats.length) {
        state.cur.tick = starts[bi + 1];
      } else if (state.cur.mi + 1 < ms.length) {
        state.cur.mi++;
        state.cur.tick = 0;
      } else {
        state.cur.tick = starts[m.beats.length - 1];
      }
    } else {
      if (b && b.rest && !b.tuplet && state.cur.tick > starts[bi] && !extendSelection) {
        state.cur.tick = Math.max(starts[bi], state.cur.tick - step);
        return;
      }
      if (bi > 0) {
        state.cur.tick = starts[bi - 1];
      } else if (state.cur.mi > 0) {
        state.cur.mi--;
        const pm = ms[state.cur.mi];
        const pst = GT.starts(pm);
        state.cur.tick = pst[pm.beats.length - 1];
      }
    }

    if (extendSelection && state.selAnchor) {
      const nowInfo = currentBeatInfo();
      state.sel = buildRangeSelection(state.selAnchor, { mi: state.cur.mi, bi: nowInfo.bi });
    }
    syncToolbarFromBeat();
  }

  function moveCursorString(delta) {
    clearDigitTimer();
    clearSelection();
    const nS = state.score.tuning.length;
    state.cur.s = Math.max(1, Math.min(nS, state.cur.s + delta));
    updateToolbarUI();
    renderOverlayOnly();
  }

  /* ---------- 小節操作・幅リセット ---------- */
  function insertMeasure(afterCurrent) {
    snapshot();
    const curM = state.score.measures[state.cur.mi];
    const nm = GT.newMeasure(curM.ts);
    const idx = afterCurrent ? state.cur.mi + 1 : state.cur.mi;
    state.score.measures.splice(idx, 0, nm);
    if (Array.isArray(state.score.practiceClips)) {
      state.score.practiceClips.forEach(c => {
        if (c.startMi >= idx) c.startMi++;
        if (c.endMi >= idx) c.endMi++;
      });
    }
    state.cur.mi = idx;
    state.cur.tick = 0;
    fullRender();
    toast(`${idx + 1}小節目を挿入しました`);
  }

  function deleteCurrentMeasure() {
    if (state.score.measures.length <= 1) {
      snapshot();
      state.score.measures[0] = GT.newMeasure(state.score.measures[0].ts);
      state.cur.tick = 0;
      fullRender();
      toast('小節をクリアしました');
      return;
    }
    snapshot();
    const idx = state.cur.mi;
    state.score.measures.splice(idx, 1);
    const maxMi = Math.max(0, state.score.measures.length - 1);
    if (Array.isArray(state.score.practiceClips)) {
      state.score.practiceClips.forEach(c => {
        if (c.startMi > idx) c.startMi--;
        if (c.endMi >= idx && c.endMi > c.startMi) c.endMi--;
        c.startMi = Math.max(0, Math.min(maxMi, c.startMi));
        c.endMi = Math.max(c.startMi, Math.min(maxMi, c.endMi));
      });
    }
    clampCursor();
    fullRender();
    toast(`${idx + 1}小節目を削除しました`);
  }

  function clearCurrentMeasure() {
    snapshot();
    const m = state.score.measures[state.cur.mi];
    m.beats = [];
    GT.normalize(m);
    state.cur.tick = 0;
    fullRender();
    toast(`${state.cur.mi + 1}小節目を空にしました（他の小節には影響しません）`);
  }

  function duplicateCurrentMeasure() {
    snapshot();
    const copy = GT.clone(state.score.measures[state.cur.mi]);
    copy.id = GT.uid();
    copy.beats.forEach(b => (b.id = GT.uid()));
    const insIdx = state.cur.mi + 1;
    state.score.measures.splice(insIdx, 0, copy);
    if (Array.isArray(state.score.practiceClips)) {
      state.score.practiceClips.forEach(c => {
        if (c.startMi >= insIdx) c.startMi++;
        if (c.endMi >= state.cur.mi) c.endMi++;
      });
    }
    state.cur.mi++;
    state.cur.tick = 0;
    fullRender();
    toast('小節を複製しました');
  }

  function resetAllMeasureWidths() {
    snapshot();
    state.score.measures.forEach(m => delete m.userW);
    fullRender();
    toast('すべての小節幅を自動整列に戻しました');
  }

  /* ---------- 描画とオーバーレイ更新 ---------- */
  function fullRender() {
    if (A.setPitchShift) A.setPitchShift(state.score.pitchShift || 0);
    state.L = R.layout(state.score, state.view);
    const svgs = R.render(state.score, state.L);
    const wrap = $('score-pages');
    wrap.innerHTML = svgs
      .map(
        (s, i) =>
          `<div class="score-page" data-page="${i}" style="width:min(${Math.round(R.W * state.view.zoom)}px, ${Math.round(100 * state.view.zoom)}%)">${s}</div>`
      )
      .join('');
    bindSvgEvents();
    renderPracticeScoreBar();
    updateToolbarUI();
    renderOverlayOnly();
    renderFretboard();
    updateStatusBar();
    saveAuto();
  }

  function renderOverlayOnly() {
    if (!state.L) return;
    const ovs = R.overlay(state.score, state.L, {
      cur: state.cur,
      sel: state.sel,
      hover: state.hover,
      barHover: state.barDrag ? state.barDrag.mi : state.barHover,
      play: state.playPos,
      step: stepTicks(),
    });
    const groups = document.querySelectorAll('#score-pages svg g.ov');
    groups.forEach((g, i) => {
      g.innerHTML = ovs[i] || '';
    });
    const shelfAddBtn = $('btn-shelf-add-prac');
    if (shelfAddBtn && state.score) {
      const selRange = getSelectionMeasureRange();
      const selLabel = selRange.hasSelection
        ? `${selRange.startMi + 1}${selRange.endMi > selRange.startMi ? '〜' + (selRange.endMi + 1) : ''}小節目を選択中`
        : `${state.cur.mi + 1}小節目`;
      shelfAddBtn.textContent = `＋ 練習箇所を保管 (${selLabel})`;
    }
    renderFretboard();
    updateStatusBar();
  }

  function bindSvgEvents() {
    const pages = document.querySelectorAll('#score-pages .score-page svg');
    pages.forEach(svg => {
      const pi = parseInt(svg.getAttribute('data-page'), 10);
      svg.addEventListener('mousemove', e => onSvgMove(e, svg, pi));
      svg.addEventListener('mouseleave', () => {
        if (!state.barDrag) {
          state.hover = null;
          state.barHover = null;
          svg.style.cursor = 'pointer';
          renderOverlayOnly();
        }
      });
      svg.addEventListener('mousedown', e => onSvgDown(e, svg, pi));
      svg.addEventListener('dblclick', e => onSvgDblClick(e, svg, pi));
    });
  }

  /* 小節線のドラッグ中グローバル移動＆終了ハンドラ */
  window.addEventListener('mousemove', e => {
    if (!state.barDrag) return;
    const bd = state.barDrag;
    const svg = document.querySelector(`#score-pages svg[data-page="${bd.page}"]`);
    if (!svg) return;
    const { x } = svgCoords(e, svg);
    const dx = x - bd.startX;
    const avail = state.L.avail;
    const newW = Math.max(bd.minW, Math.min(avail, bd.startW + dx));
    const actualDx = newW - bd.startW;

    state.score.measures[bd.mi].userW = newW;
    // 同じ段のすぐ右隣のカスタム幅小節がある場合は、段落ちしないよう隣の幅を逆方向に伸縮する
    if (bd.nextMi != null && bd.nextStartW != null) {
      const nextM = state.score.measures[bd.nextMi];
      if (nextM && nextM.userW != null) {
        nextM.userW = Math.max(bd.nextMinW, bd.nextStartW - actualDx);
      }
    }
    fullRender();
  });

  window.addEventListener('mouseup', () => {
    if (state.barDrag) {
      state.barDrag = null;
      document.body.style.cursor = '';
      renderOverlayOnly();
    }
    state.dragging = false;
  });

  function svgCoords(e, svg) {
    const pt = svg.createSVGPoint();
    const touch = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]);
    pt.x = touch ? touch.clientX : e.clientX;
    pt.y = touch ? touch.clientY : e.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function onSvgDblClick(e, svg, pi) {
    const { x, y } = svgCoords(e, svg);
    const bh = R.hitBarline(state.score, state.L, pi, x, y);
    if (bh) {
      snapshot();
      bh.sys.mis.forEach(mi => delete state.score.measures[mi].userW);
      state.barHover = null;
      fullRender();
      toast('この段の小節幅を自動幅にリセットしました');
      return;
    }

    const hit = R.hit(state.score, state.L, pi, x, y, stepTicks());
    if (!hit) return;
    clearDigitTimer();

    // 小節の上部（コードネーム領域）または下部（メモ領域）を2回押した（ダブルクリック）ときに入力欄を開く
    if (hit.area === 'chord') {
      state.cur.mi = hit.mi;
      state.cur.tick = hit.tick;
      state.dragging = false;
      state.lastLaneClick = null;
      renderOverlayOnly();
      openChordModal({ fromChordLane: true, mi: hit.mi, tick: hit.tick });
      return;
    }
    if (hit.area === 'memo') {
      state.cur.mi = hit.mi;
      state.cur.tick = hit.tick;
      state.dragging = false;
      state.lastLaneClick = null;
      renderOverlayOnly();
      openMemoModal();
      return;
    }

    const m = state.score.measures[hit.mi];
    if (!m) return;
    const bi = Math.max(0, Math.min(m.beats.length - 1, hit.bi));
    const starts = GT.starts(m);
    state.cur.mi = hit.mi;
    state.cur.tick = starts[bi] || 0;
    if (hit.area === 'tab' && hit.s) state.cur.s = hit.s;
    state.selAnchor = { mi: hit.mi, bi };
    state.sel = [{ mi: hit.mi, bi }];
    state.dragging = false;
    syncToolbarFromBeat();
    const b = m.beats[bi];
    if (b && !b.rest && b.notes.length) {
      A.previewBeat(state.score, b);
    }
    renderOverlayOnly();
    toast('全6弦を一括選択しました（Backspace / Deleteで一括削除・奏法や音価も一括操作可）');
  }

  function onSvgMove(e, svg, pi) {
    if (A.isPlaying() || state.barDrag) return;
    const { x, y } = svgCoords(e, svg);

    // 範囲選択ドラッグ中でなければ小節線のホバー判定を行う
    if (!state.dragging) {
      const bh = R.hitBarline(state.score, state.L, pi, x, y);
      if (bh) {
        state.barHover = bh.mi;
        state.hover = null;
        svg.style.cursor = 'ew-resize';
        renderOverlayOnly();
        return;
      } else if (state.barHover != null) {
        state.barHover = null;
        svg.style.cursor = 'pointer';
      }
    }

    const hit = R.hit(state.score, state.L, pi, x, y, stepTicks());
    if (!hit) {
      if (state.hover) {
        state.hover = null;
        renderOverlayOnly();
      }
      return;
    }

    if (state.dragging && state.selAnchor) {
      if (hit.mi !== state.selAnchor.mi || hit.bi !== state.selAnchor.bi || state.sel.length > 1) {
        state.sel = buildRangeSelection(state.selAnchor, { mi: hit.mi, bi: hit.bi });
        state.cur.mi = hit.mi;
        state.cur.tick = GT.starts(state.score.measures[hit.mi])[hit.bi] || 0;
        renderOverlayOnly();
        return;
      }
    }

    if (hit.area === 'chord' || hit.area === 'memo') {
      state.hover = {
        mi: hit.mi,
        bi: hit.bi,
        tick: hit.tick,
        area: hit.area,
      };
    } else if (hit.area === 'std') {
      const writtenMidi = R.posToMidi(hit.pos, state.score.key);
      const soundingMidi = writtenMidi - 12;
      const m = state.score.measures[hit.mi];
      const sf = findBestStringFret(soundingMidi, m, hit.tick);
      state.hover = {
        mi: hit.mi,
        bi: hit.bi,
        tick: hit.tick,
        area: 'std',
        pos: hit.pos,
        add: !!sf,
        preview: sf,
        name: sf ? GT.midiName(GT.pitch(state.score, sf)) : '',
      };
    } else {
      state.hover = {
        mi: hit.mi,
        bi: hit.bi,
        tick: hit.tick,
        area: 'tab',
        s: hit.s,
      };
    }
    renderOverlayOnly();
  }

  function onSvgDown(e, svg, pi) {
    if (e.button !== 0) return;
    if (e.target && e.target.getAttribute('data-role') === 'title') {
      openScoreMetaModal();
      return;
    }
    if (e.target && e.target.getAttribute('data-role') === 'score-memo') {
      openMemoModal();
      return;
    }
    // ダブルクリックの2回目のmousedownでは余計なドラッグや単音トグルを行わず onSvgDblClick に委ねる
    if (e.detail >= 2) return;
    const { x, y } = svgCoords(e, svg);

    // 1. 小節線の上を押した場合は小節幅ドラッグ開始！
    const bh = R.hitBarline(state.score, state.L, pi, x, y);
    if (bh && !e.shiftKey) {
      snapshot();
      const sys = bh.sys;
      const posInSys = sys.mis.indexOf(bh.mi);
      // ドラッグ対象より左にある同段の小節の現在幅を固定し、ドラッグ中の小節線がマウスに1:1追従するようにする
      for (let i = 0; i <= posInSys; i++) {
        const mj = sys.mis[i];
        state.score.measures[mj].userW = state.L.ms[mj].w;
      }
      const nextMi = posInSys + 1 < sys.mis.length ? sys.mis[posInSys + 1] : null;
      state.barDrag = {
        mi: bh.mi,
        page: pi,
        startX: x,
        startW: state.L.ms[bh.mi].w,
        minW: state.L.ms[bh.mi].minW || 70,
        nextMi,
        nextStartW: nextMi != null ? state.L.ms[nextMi].w : null,
        nextMinW: nextMi != null ? state.L.ms[nextMi].minW || 70 : null,
      };
      document.body.style.cursor = 'ew-resize';
      renderOverlayOnly();
      return;
    }

    const hit = R.hit(state.score, state.L, pi, x, y, stepTicks());
    if (!hit) return;

    clearDigitTimer();

    // 2. 小節の上部（コードネーム欄）または下部（メモ欄）：1回押すと入力ガイド枠を表示し、2回続けて押すと入力モーダルを開く
    if ((hit.area === 'chord' || hit.area === 'memo') && !e.shiftKey) {
      state.cur.mi = hit.mi;
      state.cur.tick = hit.tick;
      state.dragging = false;
      const now = Date.now();
      const prev = state.lastLaneClick;
      if (prev && prev.area === hit.area && prev.mi === hit.mi && now - prev.ts < 900) {
        state.lastLaneClick = null;
        renderOverlayOnly();
        if (hit.area === 'chord') {
          openChordModal({ fromChordLane: true, mi: hit.mi, tick: hit.tick });
        } else {
          openMemoModal();
        }
        return;
      }
      state.lastLaneClick = { area: hit.area, mi: hit.mi, tick: hit.tick, ts: now };
      state.hover = { mi: hit.mi, bi: hit.bi, tick: hit.tick, area: hit.area };
      renderOverlayOnly();
      return;
    }
    state.lastLaneClick = null;

    if (e.shiftKey) {
      const anchor = state.selAnchor || { mi: state.cur.mi, bi: currentBeatInfo().bi };
      state.selAnchor = anchor;
      state.sel = buildRangeSelection(anchor, { mi: hit.mi, bi: hit.bi });
      state.cur.mi = hit.mi;
      state.cur.tick = hit.tick;
      renderOverlayOnly();
      return;
    }

    // タブレット等のタッチ操作で同じ拍を素早く2回タップしたときもダブルクリック（6弦一括選択）として扱う
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouchDevice && hit.area === 'tab') {
      const nowTap = Date.now();
      const prevTap = state.lastBeatTap;
      if (prevTap && prevTap.mi === hit.mi && prevTap.bi === hit.bi && nowTap - prevTap.ts < 360) {
        state.lastBeatTap = null;
        onSvgDblClick(e, svg, pi);
        return;
      }
      state.lastBeatTap = { mi: hit.mi, bi: hit.bi, ts: nowTap };
    }

    state.selAnchor = { mi: hit.mi, bi: hit.bi };
    state.sel = [];
    state.dragging = true;
    state.cur.mi = hit.mi;
    state.cur.tick = hit.tick;

    if (hit.area === 'tab') {
      state.cur.s = hit.s;
      syncToolbarFromBeat();
      const { b } = currentBeatInfo();
      if (b && !b.rest) {
        const n = b.notes.find(q => q.s === hit.s);
        if (n) A.pluck(GT.pitch(state.score, n), 0.4, { fret: n.f });
      }
      renderOverlayOnly();
    } else {
      const writtenMidi = R.posToMidi(hit.pos, state.score.key);
      const soundingMidi = writtenMidi - 12;
      const pitchOnly = state.view.mode !== 'both_oct';
      const targetPc = ((soundingMidi % 12) + 12) % 12;
      const m = state.score.measures[hit.mi];
      const info = currentBeatInfo();
      if (!info.b.rest && info.start === hit.tick) {
        const existing = info.b.notes.find(n => {
          const p = GT.pitch(state.score, n);
          return pitchOnly ? ((p % 12) + 12) % 12 === targetPc : p === soundingMidi;
        });
        if (existing) {
          snapshot();
          info.b.notes = info.b.notes.filter(n => n !== existing);
          if (!info.b.notes.length) info.b.rest = true;
          GT.normalize(m);
          fullRender();
          return;
        }
      }
      const sf = findBestStringFret(soundingMidi, m, hit.tick);
      if (sf) {
        placeFret(sf.f, sf.s, false);
      } else {
        toast('現在のチューニングの音域外です');
      }
    }
  }

  /* ---------- クイック和音バーの構築 ---------- */
  function buildQuickChordBar() {
    const bar = $('quick-chord-list');
    if (!bar) return;
    bar.innerHTML = GT.CHORDS.map(
      c => `<button type="button" class="btn qchord-btn" data-chord="${c.name}" title="${c.name} をカーソル位置に即入力">${c.name}</button>`
    ).join('');
    bar.querySelectorAll('.qchord-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-chord');
        const preset = GT.CHORDS.find(c => c.name === name);
        const adv = $('chk-chord-adv') ? $('chk-chord-adv').checked : true;
        insertChordPreset(preset, adv);
      });
    });
  }

  /* ---------- インタラクティブ指板（フレットボード：音名＋オクターブ数表示） ---------- */
  function renderFretboard() {
    const box = $('fretboard-inner');
    if (!box) return;
    const panel = $('fretboard-panel');
    panel.classList.toggle('hidden', !state.view.fretboard);
    if (!state.view.fretboard) return;

    const tuning = state.score.tuning;
    const capo = state.score.capo || 0;
    const { b } = currentBeatInfo();
    const activeNotes = {};
    if (b && !b.rest) b.notes.forEach(n => (activeNotes[n.s] = n));

    const markers = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];
    let html = '<div class="fb-grid">';
    html += '<div class="fb-row fb-head"><div class="fb-nut-lbl">弦 / 開放</div>';
    for (let f = 0; f <= GT.MAX_FRET; f++) {
      const dot = f === 12 || f === 24 ? '••' : markers.includes(f) ? '•' : '';
      html += `<div class="fb-fnum ${f === capo && capo > 0 ? 'is-capo' : ''}"><span>${f}F</span><small>${dot}</small></div>`;
    }
    html += '</div>';

    for (let s = 1; s <= tuning.length; s++) {
      const openMidi = tuning[s - 1] + capo;
      const openFull = GT.midiName(openMidi);
      const isCurStr = state.cur.s === s;
      html += `<div class="fb-row ${isCurStr ? 'cur-str' : ''}" data-s="${s}">`;
      html += `<div class="fb-str-lbl" title="${s}弦 開放 (${openFull})">${s}弦<span>${openFull}</span></div>`;
      for (let f = 0; f <= GT.MAX_FRET; f++) {
        const n = activeNotes[s];
        const isOn = n && n.f === f;
        const midi = tuning[s - 1] + capo + f;
        const pc = GT.pcName(midi);
        const oct = Math.floor(midi / 12) - 1;
        const fullName = pc + oct;
        const isSharp = pc.includes('#');
        html += `<button type="button" class="fb-cell ${f === 0 ? 'open' : ''} ${isOn ? 'active' : ''} ${isSharp ? 'sharp' : 'natural'}" data-s="${s}" data-f="${f}" data-oct="${oct}" title="${s}弦 ${f}フレット — 音名: ${fullName} (MIDI ${midi}) ／ クリックで入力・解除">`;
        html += `<span class="fb-wire"></span><span class="fb-dot"><span class="fb-nn">${pc}</span><sub class="fb-oct">${oct}</sub></span></button>`;
      }
      html += '</div>';
    }
    html += '</div>';
    box.innerHTML = html;

    box.querySelectorAll('.fb-cell').forEach(btn => {
      btn.addEventListener('click', () => {
        const s = parseInt(btn.getAttribute('data-s'), 10);
        const f = parseInt(btn.getAttribute('data-f'), 10);
        const { m, b, start } = currentBeatInfo();
        if (!b.rest && start === state.cur.tick) {
          const ex = b.notes.find(n => n.s === s && n.f === f);
          if (ex) {
            snapshot();
            b.notes = b.notes.filter(n => n !== ex);
            if (!b.notes.length) b.rest = true;
            GT.normalize(m);
            state.cur.s = s;
            fullRender();
            return;
          }
        }
        placeFret(f, s, false);
      });
    });
  }

  /* ---------- ツールバー状態反映 ---------- */
  function updateToolbarUI() {
    const { m, b } = currentBeatInfo();
    const n = currentNote() || (b && !b.rest && b.notes[0]) || null;

    document.querySelectorAll('[data-dur]').forEach(el => {
      const v = parseInt(el.getAttribute('data-dur'), 10);
      el.classList.toggle('active', state.dur.value === v);
    });
    const dotBtn = $('btn-dot');
    if (dotBtn) dotBtn.classList.toggle('active', !!state.dur.dots);
    const tupBtn = $('btn-tuplet');
    if (tupBtn) {
      const hasTup = !!(b && b.tuplet);
      tupBtn.classList.toggle('active', hasTup);
      tupBtn.innerHTML = hasTup
        ? `連符(${b.tuplet.n || 3}連) ▾ <kbd>/</kbd>`
        : `連符 ▾ <kbd>/</kbd>`;
    }

    const toggleState = (id, cond) => {
      const el = $(id);
      if (el) el.classList.toggle('active', !!cond);
    };
    toggleState('tech-hp', n && n.hp);
    toggleState('tech-slide-legato', n && n.slide === 'legato');
    toggleState('tech-slide-shift', n && n.slide === 'shift');
    toggleState('tech-slide-in', n && n.slideIn);
    toggleState('tech-slide-out', n && n.slideOut);
    toggleState('tech-bend', n && n.bend);
    toggleState('tech-vib', n && n.vib === 'normal');
    toggleState('tech-wvib', n && n.vib === 'wide');
    toggleState('tech-tap', n && n.tap);
    toggleState('tech-dead', n && n.dead);
    toggleState('tech-ghost', n && n.ghost);
    toggleState('tech-harm-n', n && n.harm === 'N');
    toggleState('tech-harm-a', n && (n.harm === 'A' || n.harm === 'P'));
    toggleState('tech-tie', n && n.tie);
    toggleState('tech-pm', b && !b.rest && b.pm);
    toggleState('tech-lr', b && !b.rest && b.lr);
    toggleState('tech-accent', n && n.accent === 1);
    toggleState('tech-haccent', n && n.accent === 2);
    toggleState('tech-stacc', n && n.stacc);
    toggleState('tech-stroke-down', b && !b.rest && b.stroke === 'down');
    toggleState('tech-stroke-up', b && !b.rest && b.stroke === 'up');
    toggleState('tech-arp-up', b && !b.rest && b.arp === 'up');
    toggleState('tech-arp-down', b && !b.rest && b.arp === 'down');
    toggleState('tech-trem', b && !b.rest && b.trem);

    toggleState('bar-rep-start', m && m.repStart);
    toggleState('bar-rep-end', m && m.repEnd);
    toggleState('btn-auto-adv', state.autoAdv);
    toggleState('btn-loop', A.getLoop());
    const metroOn = A.getMetro();
    toggleState('btn-metro', metroOn);
    toggleState('prac-btn-metro', metroOn);
    const metroBtn = $('btn-metro');
    if (metroBtn) metroBtn.textContent = metroOn ? '⏱ メトロノーム: ON' : '⏱ メトロノーム: OFF';
    const pracMetroBtn = $('prac-btn-metro');
    if (pracMetroBtn) pracMetroBtn.textContent = metroOn ? '⏱ メトロノーム: ON' : '⏱ メトロノーム: OFF';
    toggleState('btn-fretboard', state.view.fretboard);

    const bpmInput = $('input-bpm');
    if (bpmInput && document.activeElement !== bpmInput) bpmInput.value = state.score.tempo;
    const speedSel = $('select-play-speed');
    if (speedSel && A.getSpeed) {
      const spd = Math.round(A.getSpeed() * 20) / 20;
      if (document.activeElement !== speedSel) speedSel.value = String(spd);
      const pct = Math.max(0, Math.min(100, ((spd - 0.25) / (2.0 - 0.25)) * 100));
      speedSel.style.setProperty('--speed-pct', `${pct.toFixed(2)}%`);
      const speedBadge = $('btn-speed-reset');
      if (speedBadge) speedBadge.textContent = `×${spd.toFixed(2)}`;
      const speedBox = speedSel.closest('.speed-box');
      if (speedBox) speedBox.classList.toggle('is-modified', Math.abs(spd - 1) > 0.01);
    }
    const pitchSel = $('select-pitch-shift');
    if (pitchSel) {
      const ps = state.score.pitchShift || 0;
      pitchSel.value = String(ps);
      const pitchBox = pitchSel.closest('.pitch-box');
      if (pitchBox) pitchBox.classList.toggle('is-modified', ps !== 0);
    }
    const tsBtn = $('btn-timesig');
    if (tsBtn && m) tsBtn.textContent = `${m.ts.n}/${m.ts.d}拍子`;
    const tuningSel = $('select-tuning');
    if (tuningSel) tuningSel.value = state.score.tuningId || 'standard';
    const capoSel = $('select-capo');
    if (capoSel) capoSel.value = String(state.score.capo || 0);
    const viewSel = $('select-view');
    if (viewSel) viewSel.value = state.view.mode;
    const toggleStdBtn = $('btn-toggle-std');
    if (toggleStdBtn) {
      const isHidden = state.view.mode === 'tab';
      toggleStdBtn.classList.toggle('active', isHidden);
      toggleStdBtn.textContent = isHidden ? '🎼 五線譜を表示' : '🎼 五線譜を隠す';
    }
    updateHistoryButtons();
  }

  function updateStatusBar() {
    const { m, bi, b } = currentBeatInfo();
    const posEl = $('status-pos');
    const noteEl = $('status-note');
    const durEl = $('status-dur');
    if (posEl) {
      let selTxt = '';
      if (state.sel && state.sel.length === 1) selTxt = ' [全6弦一括選択中]';
      else if (state.sel && state.sel.length > 1) selTxt = ` [範囲選択: ${state.sel.length}拍 (全6弦)]`;
      posEl.textContent = `小節 ${state.cur.mi + 1}/${state.score.measures.length} ・ 拍 ${bi + 1}/${m.beats.length} ・ ${
        state.sel && state.sel.length >= 1 ? '全6弦' : state.cur.s + '弦'
      }${selTxt}`;
    }
    if (durEl) {
      const spd = A.getSpeed ? A.getSpeed() : 1;
      const ps = state.score.pitchShift || 0;
      const spdTxt = Math.abs(spd - 1) > 0.01 ? ` ｜ 再生速度: ×${spd}` : '';
      const psTxt = ps !== 0 ? ` ｜ Pitch: ${ps > 0 ? '+' + ps : ps}半音` : '';
      durEl.textContent = `音価: ${GT.durName(state.dur.value, state.dur.dots)}${b && b.tuplet ? ` (${GT.tupletLabel(b.tuplet)})` : ''}${spdTxt}${psTxt}`;
    }
    if (noteEl) {
      if (state.barHover != null || state.barDrag != null) {
        const targetMi = state.barDrag ? state.barDrag.mi : state.barHover;
        noteEl.textContent = `↔ ${targetMi + 1}小節目の右端線をドラッグして幅を調節（ダブルクリックでこの段の幅を自動に戻す）`;
        return;
      }
      if (state.hover && state.hover.area === 'chord') {
        noteEl.textContent = `🎵 ${state.hover.mi + 1}小節目の上をクリックしてコードネームを入力・編集（ショートカット: Cキー）`;
        return;
      }
      if (state.hover && state.hover.area === 'memo') {
        noteEl.textContent = `📝 ${state.hover.mi + 1}小節目の下をクリックして小節メモ・注釈を入力・編集（ショートカット: Mキー）`;
        return;
      }
      if (state.sel && state.sel.length === 1) {
        const notesDesc =
          b && !b.rest && b.notes.length
            ? b.notes
                .slice()
                .sort((a, z) => z.s - a.s)
                .map(x => `${x.s}弦${x.f}F`)
                .join(' + ')
            : '休符';
        noteEl.textContent = `全6弦選択中 (${notesDesc}) — Backspace / Deleteで全6弦を一括削除・奏法や音価も一括操作`;
        return;
      }
      const n = currentNote();
      if (n) {
        const p = GT.pitch(state.score, n);
        const oct = Math.floor(p / 12) - 1;
        noteEl.textContent = `${n.s}弦 ${n.f}F (音名: ${GT.midiName(p)} / オクターブ ${oct}) — 小節上クリックでコード名・小節下クリックでメモ入力`;
      } else {
        const openP = state.score.tuning[state.cur.s - 1] + (state.score.capo || 0);
        noteEl.textContent = b && b.rest
          ? `休符 — ${state.cur.s}弦開放: ${GT.midiName(openP)}（小節上クリックでコード名・小節下クリックでメモ入力）`
          : `空の弦 — ${state.cur.s}弦開放: ${GT.midiName(openP)}（ダブルクリックでこの拍の6弦すべてを一括選択）`;
      }
    }
  }

  /* ---------- モーダル類 ---------- */
  function openModal(title, bodyHtml, onOk) {
    const back = $('modal-backdrop');
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = bodyHtml;
    back.classList.remove('hidden');
    const okBtn = $('modal-ok');
    const cancelBtn = $('modal-cancel');
    const close = () => back.classList.add('hidden');
    okBtn.onclick = () => {
      if (onOk() !== false) close();
    };
    cancelBtn.onclick = close;
    const firstInput = $('modal-body').querySelector('input, select');
    if (firstInput) setTimeout(() => firstInput.focus(), 30);
  }

  function openBendModal() {
    clearDigitTimer();
    let { m, bi, b } = currentBeatInfo();
    // 自動送り等で直後の休符にカーソルがある場合、直前の拍に音符があれば自動的にその拍を対象にする
    if ((!b || b.rest || !b.notes.length) && (!state.sel || !state.sel.length)) {
      if (bi > 0 && m.beats[bi - 1] && !m.beats[bi - 1].rest && m.beats[bi - 1].notes.length) {
        const starts = GT.starts(m);
        state.cur.tick = starts[bi - 1];
        const prevInfo = currentBeatInfo();
        m = prevInfo.m;
        bi = prevInfo.bi;
        b = prevInfo.b;
      }
    }

    let refNote = null;
    if (state.sel && state.sel.length >= 1) {
      for (const s of state.sel) {
        const sb = state.score.measures[s.mi]?.beats[s.bi];
        if (sb && !sb.rest && sb.notes.length) {
          refNote = sb.notes.find(x => x.s === state.cur.s) || sb.notes[0];
          break;
        }
      }
    } else if (b && !b.rest && b.notes.length) {
      refNote = currentNote() || b.notes[0];
    }

    if (!refNote) {
      toast('チョーキングを設定する音符にカーソルを合わせてください');
      return;
    }

    const targetMi = state.cur.mi;
    const targetTick = state.cur.tick;
    const targetStr = refNote.s;
    const curType = (refNote.bend && refNote.bend.type) || 'bend';
    const curAmt = (refNote.bend && refNote.bend.amt) || 1;
    const html = `
      <div class="form-row">
        <label>チョーキングの種類</label>
        <select id="bend-type">
          <option value="bend" ${curType === 'bend' ? 'selected' : ''}>チョーキング (Bend Up)</option>
          <option value="bendRelease" ${curType === 'bendRelease' ? 'selected' : ''}>チョーキング＆リリース (Bend & Release)</option>
          <option value="prebend" ${curType === 'prebend' ? 'selected' : ''}>プリベンド (Pre-bend)</option>
          <option value="prebendRelease" ${curType === 'prebendRelease' ? 'selected' : ''}>プリベンド＆リリース (Pre-bend & Release)</option>
          <option value="none">解除 (なし)</option>
        </select>
      </div>
      <div class="form-row">
        <label>音程変化量</label>
        <select id="bend-amt">
          <option value="0.25" ${curAmt === 0.25 ? 'selected' : ''}>1/4音 (クォーターチョーキング)</option>
          <option value="0.5" ${curAmt === 0.5 ? 'selected' : ''}>半音 (1/2)</option>
          <option value="1" ${curAmt === 1 ? 'selected' : ''}>1音 (Full)</option>
          <option value="1.5" ${curAmt === 1.5 ? 'selected' : ''}>1音半 (1½)</option>
          <option value="2" ${curAmt === 2 ? 'selected' : ''}>2音 (2)</option>
        </select>
      </div>`;
    openModal('チョーキング（ベンド）設定', html, () => {
      const tp = $('bend-type').value;
      const amt = parseFloat($('bend-amt').value) || 1;
      snapshot();

      if (state.sel && state.sel.length >= 1) {
        let previewB = null;
        state.sel.forEach(s => {
          const sb = state.score.measures[s.mi]?.beats[s.bi];
          if (sb && !sb.rest && sb.notes.length) {
            if (!previewB) previewB = sb;
            sb.notes.forEach(nn => {
              if (tp === 'none') delete nn.bend;
              else nn.bend = { type: tp, amt };
            });
          }
        });
        if (previewB) A.previewBeat(state.score, previewB);
        fullRender();
        toast(tp === 'none' ? 'チョーキングを解除しました' : `チョーキング (${R.bendLabel(amt)}) を適用しました`);
        return;
      }

      state.cur.mi = targetMi;
      state.cur.tick = targetTick;
      const live = currentBeatInfo();
      if (!live.b || live.b.rest || !live.b.notes.length) return;
      const liveNote =
        live.b.notes.find(x => x.s === state.cur.s) ||
        live.b.notes.find(x => x.s === targetStr) ||
        live.b.notes[0];
      if (liveNote) {
        state.cur.s = liveNote.s;
        if (tp === 'none') delete liveNote.bend;
        else liveNote.bend = { type: tp, amt };
      }
      A.previewBeat(state.score, live.b);
      fullRender();
      toast(tp === 'none' ? 'チョーキングを解除しました' : `チョーキング (${R.bendLabel(amt)}) を適用しました`);
    });
  }

  function openChordModal(opts) {
    opts = opts || {};
    const fromLane = !!opts.fromChordLane;
    const targetMi = opts.mi != null ? opts.mi : state.cur.mi;
    const targetTick = opts.tick != null ? opts.tick : state.cur.tick;
    state.cur.mi = targetMi;
    state.cur.tick = targetTick;
    const { bi, b, start } = currentBeatInfo();
    const curChord = (b && start === targetTick && b.chord) || (b && !b.rest && b.chord) || '';
    const extraChords = ['Cmaj7', 'Fmaj7', 'G7', 'E7', 'A7', 'D7', 'B7', 'Dm7', 'Em7', 'Am7', 'Bm7', 'F#m', 'C#m', 'Bm7-5', 'Csus4', 'Dsus4', 'Esus4', 'Gsus4', 'Asus4', 'Cadd9', 'G/B', 'D/F#'];
    const allChipNames = Array.from(new Set(GT.CHORDS.map(c => c.name).concat(extraChords)));
    const chips = allChipNames.map(name => {
      const preset = GT.CHORDS.find(c => c.name === name);
      const tip = preset ? `押さえ方あり: ${preset.frets.join(',')}` : `${name} を入力`;
      return `<button type="button" class="chord-chip" data-name="${name}" title="${tip}">${name}</button>`;
    }).join('');
    const html = `
      <div class="form-row">
        <label>🎵 コードネーム（${targetMi + 1}小節目・拍${bi + 1} の上に表示 ／ スペース区切りで複数拍へ連続配置も可）</label>
        <div style="display:flex;gap:6px;">
          <input type="text" id="chord-name-input" value="${curChord}" placeholder="例: C, Am7, G/B または C G Am F (空欄で削除)"/>
          <button type="button" class="btn danger" id="chord-clear-btn" title="この位置のコードネームを消去">消去</button>
        </div>
      </div>
      <div class="form-row">
        <label class="chk-label">
          <input type="checkbox" id="chord-insert-notes" ${fromLane ? '' : 'checked'}/>
          同時にギターの押さえ方（フレット番号）もTAB譜へ入力する
        </label>
      </div>
      <div class="form-row">
        <label>ワンクリック選択（クリックで入力欄へセット・ダブルクリックで即確定）</label>
        <div class="chord-chip-grid">${chips}</div>
      </div>`;
    openModal(`🎵 小節の上にコードネームを書く（${targetMi + 1}小節目）`, html, () => {
      const rawVal = $('chord-name-input').value.trim();
      const insertNotes = $('chord-insert-notes').checked;
      state.cur.mi = targetMi;
      state.cur.tick = targetTick;
      const liveM = state.score.measures[targetMi];
      if (!liveM) return;

      // スペース区切りで複数コードが入力された場合（例: "C G" や "Am F C G"）は小節内の拍ごとに順番に割り当てる
      const parts = rawVal ? rawVal.split(/\s+/).filter(Boolean) : [];
      if (parts.length > 1) {
        snapshot();
        const cap = GT.cap(liveM);
        const step = Math.max(240, Math.floor(cap / parts.length));
        parts.forEach((chName, idx) => {
          const tk = Math.min(cap - 60, idx * step);
          if (GT.setChordAtTick) GT.setChordAtTick(liveM, tk, chName);
        });
        fullRender();
        toast(`${targetMi + 1}小節目の上にコード進行（${parts.join(' → ')}）を書き込みました`);
        return;
      }

      const val = parts[0] || '';
      const preset = GT.CHORDS.find(c => c.name.toLowerCase() === val.toLowerCase());
      if (insertNotes && preset) {
        insertChordPreset(preset, false);
        return;
      }
      snapshot();
      if (GT.setChordAtTick) {
        GT.setChordAtTick(liveM, targetTick, val);
      } else {
        const info = currentBeatInfo();
        if (val) info.b.chord = val;
        else delete info.b.chord;
      }
      fullRender();
      toast(val ? `🎵 コードネーム「${val}」を小節の上に書き込みました` : 'コードネームを削除しました');
    });
    setTimeout(() => {
      const inp = $('chord-name-input');
      if (inp) inp.select();
      const clr = $('chord-clear-btn');
      if (clr) {
        clr.addEventListener('click', () => {
          if (inp) inp.value = '';
          const okBtn = $('modal-ok');
          if (okBtn && typeof okBtn.onclick === 'function') okBtn.onclick();
        });
      }
      document.querySelectorAll('#modal-body .chord-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          if (inp) {
            inp.value = btn.getAttribute('data-name');
            inp.focus();
          }
        });
        btn.addEventListener('dblclick', () => {
          if (inp) inp.value = btn.getAttribute('data-name');
          const okBtn = $('modal-ok');
          if (okBtn && typeof okBtn.onclick === 'function') okBtn.onclick();
        });
      });
    }, 10);
  }

  function openMemoModal() {
    const targetMi = state.cur.mi;
    const targetTick = state.cur.tick;
    const { m, bi, b } = currentBeatInfo();
    const secChips = ['Intro', 'Aメロ', 'Bメロ', 'サビ', 'Interlude', 'Guitar Solo', 'Bridge', 'Outro', 'Coda']
      .map(s => `<button type="button" class="chord-chip sec-chip" data-sec="${s}">${s}</button>`)
      .join('');
    const html = `
      <div class="form-row">
        <label>📝 この小節のメモ（${targetMi + 1}小節目の下のメモ欄に表示されます）</label>
        <input type="text" id="memo-measure-input" value="${m.memo || ''}" placeholder="例: ここはブリッジミュート強めで / 2回目はリットする / 指使い注意"/>
      </div>
      <div class="form-row">
        <label>💬 現在の拍（${bi + 1}拍目）のワンポイント注釈（小節の上に表示）</label>
        <input type="text" id="txt-input" value="${b.text || ''}" placeholder="例: Clean tone, アルペジオで, ピック弾き"/>
      </div>
      <div class="form-row">
        <label>🏷 セクション見出し（小節先頭の黒ラベル: Intro, Aメロ, サビ など）</label>
        <input type="text" id="sec-input" value="${m.section || ''}" placeholder="例: Intro, Aメロ, サビ, Guitar Solo"/>
        <div class="chord-chip-grid" style="margin-top:4px;">${secChips}</div>
      </div>
      <div class="form-row">
        <label>📌 曲全体のメモ（スコア上部のタイトル下に表示されます）</label>
        <input type="text" id="memo-score-input" value="${state.score.memo || ''}" placeholder="例: 原曲キー / アンプ設定: Gain 6, Treble 7 / 練習目標BPM=120"/>
      </div>`;
    openModal(`📝 メモ・セクション注釈（${targetMi + 1}小節目）`, html, () => {
      snapshot();
      state.cur.mi = targetMi;
      state.cur.tick = targetTick;
      const live = currentBeatInfo();
      live.m.memo = $('memo-measure-input').value.trim();
      live.m.section = $('sec-input').value.trim();
      const t = $('txt-input').value.trim();
      if (t) live.b.text = t;
      else delete live.b.text;
      state.score.memo = $('memo-score-input').value.trim();
      fullRender();
      toast('📝 メモ・注釈を更新しました');
    });
    setTimeout(() => {
      document.querySelectorAll('#modal-body .sec-chip').forEach(btn => {
        btn.addEventListener('click', () => {
          const inp = $('sec-input');
          if (inp) inp.value = btn.getAttribute('data-sec');
        });
      });
    }, 10);
  }

  function openSectionTextModal() {
    openMemoModal();
  }

  function openPitchShiftModal() {
    const curPs = state.score.pitchShift || 0;
    const hasSel = state.sel && state.sel.length > 0;
    const html = `
      <div class="form-row">
        <label>🎚 1. 再生ピッチシフト（TAB譜のフレット番号は変えずに再生音のキーだけ半音単位で変更）</label>
        <select id="modal-pitch-shift">
          ${[-12, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 12]
            .map(
              v =>
                `<option value="${v}" ${curPs === v ? 'selected' : ''}>${
                  v === 0 ? '±0 (原曲キー / 標準)' : (v > 0 ? '+' + v : v) + ' 半音'
                }</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="form-row" style="margin-top:10px;padding-top:10px;border-top:1px solid #334155;">
        <label>🎸 2. TAB譜のフレット番号自体を一括シフト（移調・トランスポーズ）</label>
        <p style="font-size:11.5px;color:#94a3b8;margin-bottom:6px;">
          対象範囲: <b>${hasSel ? `現在選択中の ${state.sel.length} 拍` : 'スコア全体（すべての小節）'}</b>
        </p>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" class="btn" data-fshift="-12">-12F (1Oct↓)</button>
          <button type="button" class="btn" data-fshift="-2">-2F (全音↓)</button>
          <button type="button" class="btn" data-fshift="-1">-1F (半音↓)</button>
          <button type="button" class="btn" data-fshift="1">+1F (半音↑)</button>
          <button type="button" class="btn" data-fshift="2">+2F (全音↑)</button>
          <button type="button" class="btn" data-fshift="12">+12F (1Oct↑)</button>
        </div>
      </div>`;
    openModal('🎚 ピッチシフト ＆ フレット一括移調', html, () => {
      const nextPs = parseInt($('modal-pitch-shift').value, 10) || 0;
      snapshot();
      state.score.pitchShift = nextPs;
      if (A.setPitchShift) A.setPitchShift(nextPs);
      fullRender();
      toast(nextPs === 0 ? '再生ピッチシフトを ±0（標準）に戻しました' : `🎚 再生ピッチシフトを ${nextPs > 0 ? '+' + nextPs : nextPs} 半音に設定しました`);
    });
    setTimeout(() => {
      document.querySelectorAll('#modal-body [data-fshift]').forEach(btn => {
        btn.addEventListener('click', () => {
          const delta = parseInt(btn.getAttribute('data-fshift'), 10) || 0;
          if (!delta) return;
          snapshot();
          const targets =
            state.sel && state.sel.length > 0
              ? state.sel.map(s => state.score.measures[s.mi]?.beats[s.bi]).filter(Boolean)
              : state.score.measures.flatMap(m => m.beats);
          let count = 0;
          targets.forEach(b => {
            if (b && !b.rest && Array.isArray(b.notes)) {
              b.notes.forEach(n => {
                if (!n.dead) {
                  n.f = Math.max(0, Math.min(GT.MAX_FRET, n.f + delta));
                  count++;
                }
              });
            }
          });
          fullRender();
          toast(`🎸 ${count}個の音符のフレットを ${delta > 0 ? '+' + delta : delta}F シフトしました`);
        });
      });
    }, 10);
  }

  function openTimeSigModal() {
    const { m } = currentBeatInfo();
    const html = `
      <div class="form-row">
        <label>分子（1小節の拍数）</label>
        <input type="number" id="ts-n" min="1" max="16" value="${m.ts.n}"/>
      </div>
      <div class="form-row">
        <label>分母（基準の音価）</label>
        <select id="ts-d">
          <option value="2" ${m.ts.d === 2 ? 'selected' : ''}>2 (2分音符)</option>
          <option value="4" ${m.ts.d === 4 ? 'selected' : ''}>4 (4分音符)</option>
          <option value="8" ${m.ts.d === 8 ? 'selected' : ''}>8 (8分音符)</option>
          <option value="16" ${m.ts.d === 16 ? 'selected' : ''}>16 (16分音符)</option>
        </select>
      </div>
      <div class="form-row">
        <label class="chk-label"><input type="checkbox" id="ts-following" checked/> この小節以降すべてに適用する</label>
      </div>`;
    openModal('拍子記号の変更', html, () => {
      const n = Math.max(1, Math.min(16, parseInt($('ts-n').value, 10) || 4));
      const d = parseInt($('ts-d').value, 10) || 4;
      const follow = $('ts-following').checked;
      snapshot();
      const end = follow ? state.score.measures.length - 1 : state.cur.mi;
      for (let i = state.cur.mi; i <= end; i++) {
        state.score.measures[i].ts = { n, d };
        GT.normalize(state.score.measures[i]);
      }
      clampCursor();
      fullRender();
    });
  }

  function openScoreMetaModal() {
    const s = state.score;
    const keyOpts = R.KEYS.map(
      ([k, name]) => `<option value="${k}" ${s.key === k ? 'selected' : ''}>${name} (${k > 0 ? '♯×' + k : k < 0 ? '♭×' + -k : '調号なし'})</option>`
    ).join('');
    const html = `
      <div class="form-row">
        <label>曲タイトル</label>
        <input type="text" id="meta-title" value="${s.title || ''}"/>
      </div>
      <div class="form-row">
        <label>アーティスト / 作曲者</label>
        <input type="text" id="meta-comp" value="${s.composer || ''}"/>
      </div>
      <div class="form-row">
        <label>調号（五線譜の♯/♭表示）</label>
        <select id="meta-key">${keyOpts}</select>
      </div>`;
    openModal('スコア情報・調号設定', html, () => {
      snapshot();
      state.score.title = $('meta-title').value.trim() || '無題のスコア';
      state.score.composer = $('meta-comp').value.trim();
      state.score.key = parseInt($('meta-key').value, 10) || 0;
      fullRender();
    });
  }

  /* ---------- 集中練習（部分抽出・元楽譜連動の練習リスト＆専用ポップアップ） ---------- */
  let activePracticeClipId = null;
  let practiceSubScore = null;
  let practiceSubL = null;
  let practicePlayPos = null;
  let savedMainLoopBeforePractice = false;

  const escHtml = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function ensurePracticeClips() {
    if (!state.score) return [];
    if (!Array.isArray(state.score.practiceClips)) state.score.practiceClips = [];
    return state.score.practiceClips;
  }

  function formatClipRangeLabel(clip) {
    const s = (Number(clip.startMi) || 0) + 1;
    const e = (Number(clip.endMi != null ? clip.endMi : clip.startMi) || 0) + 1;
    return s === e ? `小節 ${s}` : `小節 ${s}〜${e}`;
  }

  /** 楽譜ビュー上部に常設された「この楽譜の集中練習リスト」バーを描画 */
  function renderPracticeScoreBar() {
    const bar = $('practice-score-bar');
    if (!bar || !state.score) return;
    const clips = ensurePracticeClips();
    const selRange = getSelectionMeasureRange();
    const selLabel = selRange.hasSelection
      ? `${selRange.startMi + 1}${selRange.endMi > selRange.startMi ? '〜' + (selRange.endMi + 1) : ''}小節目を選択中`
      : `${state.cur.mi + 1}小節目`;

    let chipsHtml = '';
    if (!clips.length) {
      chipsHtml = `<span class="prac-bar-empty">練習したい箇所を選択して「＋ 練習箇所を保管」を押すと、この楽譜専用の練習フレーズとして登録され、1クリックで抽出ポップアップ練習できます。</span>`;
    } else {
      chipsHtml = clips
        .map(c => {
          const rangeTxt = formatClipRangeLabel(c);
          const spdTxt = `×${(Number(c.speed) || 1).toFixed(2)}`;
          return `<div class="prac-chip" data-cid="${escHtml(c.id)}">
            <button type="button" class="prac-chip-main" data-open-cid="${escHtml(c.id)}" title="クリックして「${escHtml(c.name)}」(${rangeTxt}) の集中練習ポップアップを開く">
              <span class="prac-chip-range">${escHtml(rangeTxt)}</span>
              <span>${escHtml(c.name)}</span>
              <span class="prac-chip-spd">${spdTxt}</span>
            </button>
            <button type="button" class="prac-chip-del" data-del-cid="${escHtml(c.id)}" title="この練習箇所をリストから削除">✕</button>
          </div>`;
        })
        .join('');
    }

    bar.innerHTML = `
      <div class="prac-bar-head">
        <span class="prac-bar-label">🎯 集中練習 (${clips.length})</span>
        <button type="button" class="btn practice-accent-btn" id="btn-shelf-add-prac" title="現在選択している範囲（${selLabel}）または指定した小節をこの楽譜の練習リストに保管します">＋ 練習箇所を保管 (${selLabel})</button>
        <button type="button" class="btn" id="btn-shelf-list-prac" title="この楽譜に保管された練習したい部分の一覧を開きます">📋 一覧 (${clips.length})</button>
      </div>
      <div class="prac-bar-chips">${chipsHtml}</div>
    `;

    const addBtn = $('btn-shelf-add-prac');
    if (addBtn) addBtn.addEventListener('click', openAddPracticeModal);
    const listBtn = $('btn-shelf-list-prac');
    if (listBtn) listBtn.addEventListener('click', openPracticeListModal);

    bar.querySelectorAll('[data-open-cid]').forEach(btn => {
      btn.addEventListener('click', () => openPracticePopup(btn.getAttribute('data-open-cid')));
    });
    bar.querySelectorAll('[data-del-cid]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const cid = btn.getAttribute('data-del-cid');
        deletePracticeClip(cid);
      });
    });
  }

  function getSelectionMeasureRange() {
    if (state.sel && state.sel.length > 0) {
      const mis = state.sel.map(x => x.mi);
      const startMi = Math.min(...mis);
      const endMi = Math.max(...mis);
      const startBeats = state.sel.filter(x => x.mi === startMi).map(x => x.bi);
      const endBeats = state.sel.filter(x => x.mi === endMi).map(x => x.bi);
      const startBi = Math.min(...startBeats);
      const endBi = Math.max(...endBeats);
      const mStart = state.score.measures[startMi];
      const mEnd = state.score.measures[endMi];
      const isPartial =
        startBi > 0 || (mEnd && endBi < mEnd.beats.length - 1);
      return { hasSelection: true, startMi, endMi, startBi, endBi, isPartial };
    }
    return {
      hasSelection: false,
      startMi: state.cur.mi,
      endMi: state.cur.mi,
      startBi: 0,
      endBi: (state.score.measures[state.cur.mi]?.beats.length || 1) - 1,
      isPartial: false,
    };
  }

  function deletePracticeClip(cid) {
    const clips = ensurePracticeClips();
    const idx = clips.findIndex(c => c.id === cid);
    if (idx < 0) return;
    const removed = clips[idx];
    snapshot();
    clips.splice(idx, 1);
    renderPracticeScoreBar();
    saveAuto();
    toast(`🗑 練習箇所「${removed.name}」を削除しました`);
  }

  /** 練習したい部分を指定して保管（＋すぐポップアップで開く）モーダル */
  function openAddPracticeModal() {
    const maxM = state.score.measures.length;
    const rng = getSelectionMeasureRange();
    const defStart = rng.startMi + 1;
    const defEnd = rng.endMi + 1;
    const secName = state.score.measures[rng.startMi]?.section || '';
    const defName = secName
      ? `${secName} (小節${defStart}${defEnd > defStart ? '〜' + defEnd : ''})`
      : `小節 ${defStart}${defEnd > defStart ? '〜' + defEnd : ''} の練習`;
    const curSpd = A.getSpeed ? Math.round(A.getSpeed() * 20) / 20 : 1.0;

    const html = `
      <div class="form-row">
        <label>🎯 抽出・保管する小節範囲（全 ${maxM} 小節中）</label>
        <div style="display:flex;align-items:center;gap:8px;">
          <input type="number" id="prac-in-start" min="1" max="${maxM}" value="${defStart}" style="width:90px;text-align:center;" />
          <span>小節目 〜</span>
          <input type="number" id="prac-in-end" min="1" max="${maxM}" value="${defEnd}" style="width:90px;text-align:center;" />
          <span>小節目まで</span>
        </div>
        <small style="color:#94a3b8;font-size:11px;">※元の楽譜（<b>${escHtml(state.score.title || '無題のスコア')}</b>）と紐づけて保管されます。</small>
      </div>
      ${
        rng.hasSelection && rng.isPartial
          ? `<div class="form-row">
              <label class="chk-label">
                <input type="checkbox" id="prac-in-trim" checked />
                選択した拍だけで小節の頭から詰め直して練習楽譜を作る（前後の未選択拍を含めない）
              </label>
            </div>`
          : ''
      }
      <div class="form-row">
        <label>🏷 練習フレーズ名（一覧に表示される名前）</label>
        <input type="text" id="prac-in-name" value="${escHtml(defName)}" placeholder="例: サビ前の速弾き / イントロリフ / ソロ前半" />
      </div>
      <div class="form-row">
        <label class="chk-label">
          <input type="checkbox" id="prac-in-open-now" checked />
          保管と同時にすぐ集中練習ポップアップを開く
        </label>
      </div>
    `;

    openModal('🎯 集中的に練習したい部分を指定して保管', html, () => {
      const sVal = Math.max(1, Math.min(maxM, parseInt($('prac-in-start').value, 10) || defStart));
      const eVal = Math.max(sVal, Math.min(maxM, parseInt($('prac-in-end').value, 10) || sVal));
      const startMi = sVal - 1;
      const endMi = eVal - 1;
      const rawName = ($('prac-in-name').value || '').trim();
      const name = rawName || `小節 ${sVal}${eVal > sVal ? '〜' + eVal : ''}`;
      const trimEl = $('prac-in-trim');
      const useBeatRange = rng.hasSelection && startMi === rng.startMi && endMi === rng.endMi && (!trimEl || trimEl.checked);
      const openNow = $('prac-in-open-now') ? $('prac-in-open-now').checked : true;

      snapshot();
      const clips = ensurePracticeClips();
      const newClip = {
        id: GT.uid(),
        name,
        startMi,
        endMi,
        startBi: useBeatRange ? rng.startBi : null,
        endBi: useBeatRange ? rng.endBi : null,
        trimBeats: useBeatRange,
        speed: curSpd,
        createdAt: Date.now(),
      };
      clips.push(newClip);
      renderPracticeScoreBar();
      saveAuto();
      toast(`🎯 「${name}」(${formatClipRangeLabel(newClip)}) をこの楽譜の練習リストに保管しました`);
      if (openNow) {
        setTimeout(() => openPracticePopup(newClip.id), 30);
      }
    });
  }

  /** この楽譜に保管されている「練習したい部分の一覧」モーダル */
  function openPracticeListModal() {
    const clips = ensurePracticeClips();
    const scoreTitle = escHtml(state.score.title || '無題のスコア');

    const buildListHtml = () => {
      const list = ensurePracticeClips();
      if (!list.length) {
        return `<div style="padding:22px;text-align:center;background:#141b29;border:1px dashed #334155;border-radius:8px;color:#94a3b8;">
          まだこの楽譜には練習箇所が保管されていません。<br>
          下の <b>「＋ 新しい練習箇所を指定して追加」</b> ボタンから登録できます。
        </div>`;
      }
      return `<div class="prac-list-grid">
        ${list
          .map(
            c => `<div class="prac-list-item" data-item-cid="${escHtml(c.id)}">
              <div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="prac-chip-range">${escHtml(formatClipRangeLabel(c))}</span>
                  <strong style="color:#f8fafc;font-size:13.5px;">${escHtml(c.name)}</strong>
                  <span class="prac-chip-spd">速度 ×${(Number(c.speed) || 1).toFixed(2)}</span>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="btn primary" data-list-open="${escHtml(c.id)}">🎯 ポップアップで練習</button>
                <button type="button" class="btn" data-list-jump="${escHtml(c.id)}" title="元の楽譜の該当小節へ移動・選択">📍 楽譜位置</button>
                <button type="button" class="btn danger" data-list-del="${escHtml(c.id)}" title="削除">🗑</button>
              </div>
            </div>`
          )
          .join('')}
      </div>`;
    };

    const html = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
        <span style="font-size:12px;color:#cbd5e1;">対象スコア: <b>${scoreTitle}</b> （保管数: <b id="prac-list-count">${clips.length}</b> 件）</span>
        <button type="button" class="btn practice-accent-btn" id="prac-list-add-new">＋ 新しい練習箇所を指定して追加</button>
      </div>
      <div id="prac-list-container">${buildListHtml()}</div>
    `;

    openModal('📋 この楽譜の集中練習リスト一覧', html, () => true);

    const bindListEvents = () => {
      const box = $('prac-list-container');
      if (!box) return;
      box.querySelectorAll('[data-list-open]').forEach(btn => {
        btn.addEventListener('click', () => {
          const cid = btn.getAttribute('data-list-open');
          $('modal-backdrop').classList.add('hidden');
          openPracticePopup(cid);
        });
      });
      box.querySelectorAll('[data-list-jump]').forEach(btn => {
        btn.addEventListener('click', () => {
          const cid = btn.getAttribute('data-list-jump');
          const c = ensurePracticeClips().find(x => x.id === cid);
          if (!c) return;
          $('modal-backdrop').classList.add('hidden');
          state.cur.mi = c.startMi;
          state.cur.tick = 0;
          const mEnd = state.score.measures[c.endMi] || state.score.measures[c.startMi];
          state.sel = buildRangeSelection(
            { mi: c.startMi, bi: 0 },
            { mi: c.endMi, bi: Math.max(0, mEnd.beats.length - 1) }
          );
          renderOverlayOnly();
          renderPracticeScoreBar();
          toast(`📍 ${formatClipRangeLabel(c)}（${c.name}）を選択しました`);
        });
      });
      box.querySelectorAll('[data-list-del]').forEach(btn => {
        btn.addEventListener('click', () => {
          const cid = btn.getAttribute('data-list-del');
          deletePracticeClip(cid);
          const cnt = $('prac-list-count');
          if (cnt) cnt.textContent = String(ensurePracticeClips().length);
          box.innerHTML = buildListHtml();
          bindListEvents();
        });
      });
    };

    setTimeout(() => {
      const addNewBtn = $('prac-list-add-new');
      if (addNewBtn) {
        addNewBtn.addEventListener('click', () => {
          $('modal-backdrop').classList.add('hidden');
          openAddPracticeModal();
        });
      }
      bindListEvents();
    }, 10);
  }

  /** 抽出した部分だけをポップアップ表示して集中練習する */
  function openPracticePopup(clipId) {
    const clips = ensurePracticeClips();
    const clip = clips.find(c => c.id === clipId);
    if (!clip) return;

    if (A.isPlaying()) A.stop(true);
    savedMainLoopBeforePractice = A.getLoop ? A.getLoop() : false;
    if (A.setLoop) A.setLoop(true);

    activePracticeClipId = clip.id;
    practicePlayPos = null;
    practiceSubScore = GT.extractPracticeScore(state.score, clip);
    practiceSubL = R.layout(practiceSubScore, { mode: state.view.mode, isPracticePopup: true });

    const spd = Number.isFinite(Number(clip.speed)) ? Math.round(Number(clip.speed) * 20) / 20 : (A.getSpeed ? A.getSpeed() : 1.0);
    if (A.setSpeed) A.setSpeed(spd);
    updateToolbarUI();
    updatePracticeSpeedUI(spd);

    const titleEl = $('prac-popup-title');
    if (titleEl) {
      titleEl.textContent = `${formatClipRangeLabel(clip)} — ${clip.name}`;
    }

    const stage = $('prac-score-stage');
    if (stage) {
      const svgs = R.render(practiceSubScore, practiceSubL);
      stage.innerHTML = svgs
        .map((s, i) => `<div class="score-page" data-prac-page="${i}">${s}</div>`)
        .join('');
      stage.querySelectorAll('svg').forEach(svg => {
        const pi = parseInt(svg.getAttribute('data-page'), 10) || 0;
        svg.addEventListener('mousedown', e => {
          if (e.button !== 0) return;
          const { x, y } = svgCoords(e, svg);
          const hit = R.hit(practiceSubScore, practiceSubL, pi, x, y, 240);
          if (!hit) return;
          startPracticePlayback(hit.mi, hit.bi);
        });
      });
    }

    const playBtn = $('prac-btn-play');
    if (playBtn) {
      playBtn.classList.remove('playing');
      playBtn.textContent = '▶ ループ再生';
    }

    const back = $('practice-backdrop');
    if (back) back.classList.remove('hidden');
  }

  function renderPracticePopupOverlay() {
    if (!practiceSubScore || !practiceSubL) return;
    const ovs = R.overlay(practiceSubScore, practiceSubL, {
      cur: null,
      sel: [],
      hover: null,
      barHover: null,
      play: practicePlayPos,
      step: 240,
    });
    const groups = document.querySelectorAll('#prac-score-stage svg g.ov');
    groups.forEach((g, i) => {
      g.innerHTML = ovs[i] || '';
    });
  }

  /** 再生中の緑のバーがある行（段）が画面の1行目（最上部）に来るように自動スクロールする */
  function scrollPlaySystemToFirstRow(containerEl, L, mi) {
    if (!containerEl || !L || !L.ms || !L.ms[mi]) return;
    const M = L.ms[mi];
    const sys = L.systems[M.sys];
    if (!sys) return;
    const svg = containerEl.querySelector(`svg[data-page="${sys.page}"]`);
    if (!svg) return;
    const contRect = containerEl.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const vbH = (svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.height) || R.H || 1520;
    const scaleY = svgRect.height / vbH;
    const sysTopPx = Math.max(0, (sys.top - 4) * scaleY);
    const currentSysViewportTop = svgRect.top - contRect.top + sysTopPx;
    const targetScrollTop = Math.max(0, containerEl.scrollTop + currentSysViewportTop - 8);
    if (Math.abs(containerEl.scrollTop - targetScrollTop) > 4) {
      containerEl.scrollTo({
        top: targetScrollTop,
        behavior: 'smooth',
      });
    }
  }

  function startPracticePlayback(startMi, startBi) {
    if (!practiceSubScore) return;
    const playBtn = $('prac-btn-play');
    if (A.setLoop) A.setLoop(true);
    if (playBtn) {
      playBtn.classList.add('playing');
      playBtn.textContent = '■ 停止';
    }
    let lastPracSysKey = '';
    A.play(
      practiceSubScore,
      startMi || 0,
      startBi || 0,
      (mi, bi) => {
        practicePlayPos = { mi, bi };
        renderPracticePopupOverlay();
        if (practiceSubL && practiceSubL.ms && practiceSubL.ms[mi]) {
          const sys = practiceSubL.systems[practiceSubL.ms[mi].sys];
          const sysKey = sys ? `${sys.page}:${sys.idx}` : '';
          if (sysKey && sysKey !== lastPracSysKey) {
            lastPracSysKey = sysKey;
            scrollPlaySystemToFirstRow($('prac-score-stage'), practiceSubL, mi);
          }
        }
      },
      () => {
        practicePlayPos = null;
        if (playBtn) {
          playBtn.classList.remove('playing');
          playBtn.textContent = '▶ ループ再生';
        }
        renderPracticePopupOverlay();
      }
    );
  }

  function togglePracticePlay() {
    if (!practiceSubScore) return;
    if (A.isPlaying()) {
      A.stop();
      return;
    }
    startPracticePlayback(0, 0);
  }

  function updatePracticeSpeedUI(spd) {
    const clamped = Math.max(0.25, Math.min(2.0, Math.round((Number(spd) || 1.0) * 20) / 20));
    const slider = $('prac-speed-slider');
    if (slider) {
      if (document.activeElement !== slider) slider.value = String(clamped);
      const pct = Math.max(0, Math.min(100, ((clamped - 0.25) / (2.0 - 0.25)) * 100));
      slider.style.setProperty('--speed-pct', `${pct.toFixed(2)}%`);
    }
    const badge = $('prac-speed-reset');
    if (badge) {
      badge.textContent = `×${clamped.toFixed(2)}`;
    }
    document.querySelectorAll('.prac-preset-btn').forEach(btn => {
      const v = parseFloat(btn.getAttribute('data-spd'));
      btn.classList.toggle('active', Math.abs(v - clamped) < 0.01);
    });
  }

  function applyPracticeSpeed(rawSpd, finalize) {
    const clamped = Math.max(0.25, Math.min(2.0, Math.round((parseFloat(rawSpd) || 1.0) * 20) / 20));
    if (A.setSpeed) A.setSpeed(clamped);
    updatePracticeSpeedUI(clamped);
    updateToolbarUI();
    updateStatusBar();

    const clip = ensurePracticeClips().find(c => c.id === activePracticeClipId);
    if (clip) {
      clip.speed = clamped;
    }

    if (finalize) {
      renderPracticeScoreBar();
      saveAuto();
      if (A.isPlaying() && practiceSubScore) {
        const curMi = practicePlayPos ? practicePlayPos.mi : 0;
        const curBi = practicePlayPos ? practicePlayPos.bi : 0;
        startPracticePlayback(curMi, curBi);
      }
    }
  }

  function closePracticePopup() {
    const back = $('practice-backdrop');
    if (!back || back.classList.contains('hidden')) return;
    if (A.isPlaying()) A.stop(true);
    if (A.setLoop) A.setLoop(savedMainLoopBeforePractice);
    practicePlayPos = null;
    activePracticeClipId = null;
    back.classList.add('hidden');
    updateToolbarUI();
    renderPracticeScoreBar();
  }

  /* ---------- クラウド保管庫（制作した楽譜一覧：ブラウザ版⇔PCアプリ版リアルタイム同期） ---------- */
  let autoCloudSyncTimer = null;

  function saveAuto() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.score));
    } catch (e) {}
    if (GT.Cloud && state.lastEditTs > 0) {
      clearTimeout(autoCloudSyncTimer);
      autoCloudSyncTimer = setTimeout(async () => {
        try {
          await GT.Cloud.saveScore(state.score, state.view.mode, false);
          await refreshLibraryCount();
        } catch (e) {}
      }, 450);
    }
  }

  async function syncCloudNow(manual) {
    if (!GT.Cloud || !GT.Cloud.syncWithSharedServer) return;
    // モーダル編集中はバックグラウンド同期で state.score を差し替えない
    if (!manual && $('modal-backdrop') && !$('modal-backdrop').classList.contains('hidden')) return;
    const localTs = Math.max(state.lastEditTs || 0, GT.Cloud.getActiveUpdatedAt() || 0);
    state.lastEditTs = localTs;
    const res = await GT.Cloud.syncWithSharedServer({
      activeScore: state.score ? GT.clone(state.score) : null,
      activeUpdatedAt: localTs,
      forcePush: !!manual,
    });
    const countEl = $('lib-count');
    if (countEl && res && Array.isArray(res.items)) {
      countEl.textContent = String(res.items.length);
    }
    const badge = $('app-mode-badge');
    if (badge) {
      const modePrefix = isStandaloneDesktopApp() ? '💻 Desktop App' : '🌐 Browser';
      badge.textContent = res && res.online ? `${modePrefix} ・ 🟢 クラウド同期済` : `${modePrefix} ・ ☁ ローカル保存`;
    }
    // 別ウィンドウ（ブラウザ版またはPCアプリ版）でより新しい編集が行われていた場合、現在の画面にも反映
    const currentTsAfterSync = Math.max(state.lastEditTs || 0, localTs);
    if (
      res &&
      res.activeScore &&
      res.activeUpdatedAt > currentTsAfterSync &&
      (!$('modal-backdrop') || $('modal-backdrop').classList.contains('hidden'))
    ) {
      state.lastEditTs = res.activeUpdatedAt;
      state.score = GT.prepare(GT.clone(res.activeScore));
      clampCursor();
      fullRender();
    }
    if ($('library-backdrop') && !$('library-backdrop').classList.contains('hidden')) {
      renderLibraryGrid(($('lib-search') && $('lib-search').value) || '');
    }
    if (manual) {
      toast('🔄 ブラウザ版とPCアプリ版のクラウド保管庫を同期しました');
    }
  }

  async function refreshLibraryCount() {
    if (!GT.Cloud) return;
    const list = await GT.Cloud.listScores();
    const el = $('lib-count');
    if (el) el.textContent = String(list.length);
    const badge = $('app-mode-badge');
    if (badge) {
      const modePrefix = isStandaloneDesktopApp() ? '💻 Desktop App' : '🌐 Browser';
      badge.textContent = GT.Cloud.lastSyncOnline ? `${modePrefix} ・ 🟢 クラウド同期済` : `${modePrefix} ・ ☁ ローカル保存`;
    }
  }

  async function saveToCloudLibrary(forceNew) {
    if (!GT.Cloud) return;
    state.lastEditTs = Date.now();
    const item = await GT.Cloud.saveScore(state.score, state.view.mode, !!forceNew);
    saveAuto();
    await refreshLibraryCount();
    toast(`☁ 「${item.title}」をクラウド保管庫に保存・同期しました`);
    if ($('library-backdrop') && !$('library-backdrop').classList.contains('hidden')) {
      renderLibraryGrid(($('lib-search') && $('lib-search').value) || '');
    }
  }

  function formatDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  async function renderLibraryGrid(filterText) {
    const grid = $('library-grid');
    if (!grid || !GT.Cloud) return;
    const all = await GT.Cloud.listScores();
    await refreshLibraryCount();
    const q = (filterText || '').trim().toLowerCase();
    const list = q
      ? all.filter(it => (it.title || '').toLowerCase().includes(q) || (it.composer || '').toLowerCase().includes(q))
      : all;

    if (!list.length) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:36px;color:#94a3b8;">
        保存された楽譜がありません。「☁ 現在の楽譜を上書き保存」または画面上部の「☁ 保存」ボタンでいつでも保存できます。
      </div>`;
      return;
    }

    const escHtml = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    grid.innerHTML = list.map(it => {
      const isCur = state.score && state.score.cloudId === it.id;
      const thumb = it.thumbSvg || GT.Cloud.buildThumbnailSvg(it.score, it.viewMode || 'both');
      return `<div class="lib-item ${isCur ? 'is-current' : ''}" data-id="${escHtml(it.id)}">
        <div class="lib-thumb" data-act="open" title="クリックしてこの楽譜を開く">
          ${thumb}
          ${isCur ? '<span class="lib-current-pill">現在開いている楽譜</span>' : ''}
        </div>
        <div class="lib-body">
          <div class="lib-title-row">
            <span class="lib-title">🎸 ${escHtml(it.title || '無題のスコア')}</span>
            <span class="lib-date">🕒 ${formatDateTime(it.updatedAt)}</span>
          </div>
          <div class="lib-meta">
            <span>👤 ${escHtml(it.composer || '作曲者未設定')}</span>
            <span>♩= ${it.tempo || 100}</span>
            <span>📏 ${it.measureCount || (it.score && it.score.measures ? it.score.measures.length : 0)} 小節</span>
          </div>
          <div class="lib-item-actions">
            <button type="button" class="btn primary" data-act="open">✏ 開く・編集</button>
            <button type="button" class="btn" data-act="view" title="制作時の楽譜デザインのまま閲覧モードで開く">👁 楽譜デザインで見る</button>
            <button type="button" class="btn" data-act="exp-pdf" title="余白の少ないA4フル幅のPDF楽譜ファイルとして直接保存">🖨 PDF保存</button>
            <button type="button" class="btn" data-act="exp-html" title="Googleドライブやブラウザでそのまま楽譜デザインで見られるHTML楽譜として保存">📄 HTML楽譜保存</button>
            <button type="button" class="btn" data-act="exp-png" title="Googleドライブやスマホでそのまま見られるPNG画像として保存">🖼 PNG画像保存</button>
            <button type="button" class="btn" data-act="dup" title="この楽譜を複製">複製</button>
            <button type="button" class="btn danger" data-act="del" title="この楽譜を一覧から削除">削除</button>
          </div>
        </div>
      </div>`;
    }).join('');

    grid.querySelectorAll('.lib-item').forEach(card => {
      const id = card.getAttribute('data-id');
      card.querySelectorAll('[data-act]').forEach(el => {
        el.addEventListener('click', async e => {
          e.stopPropagation();
          const act = el.getAttribute('data-act');
          const item = await GT.Cloud.getScore(id);
          if (!item) return;
          if (act === 'open' || act === 'view') {
            snapshot();
            state.score = GT.prepare(GT.clone(item.score));
            state.score.cloudId = item.id;
            state.cur = { mi: 0, tick: 0, s: 1 };
            state.sel = [];
            setViewOnlyMode(act === 'view');
            fullRender();
            closeLibraryModal();
            toast(act === 'view' ? `👁 「${item.title}」を楽譜閲覧モードで開きました` : `📂 「${item.title}」を読み込みました`);
          } else if (act === 'exp-pdf') {
            const ok = await GT.Cloud.exportVisualPdf(item.score, item.viewMode || state.view.mode);
            if (ok) toast(`🖨 「${item.title}」を余白最小のPDF楽譜として保存しました`);
          } else if (act === 'exp-html') {
            const ok = await GT.Cloud.exportVisualHtml(item.score, item.viewMode || state.view.mode, true);
            if (ok) toast(`📄 「${item.title}」をHTML楽譜デザインファイルとして保存しました`);
          } else if (act === 'exp-png') {
            const ok = await GT.Cloud.exportVisualPng(item.score, item.viewMode || state.view.mode);
            if (ok) toast(`🖼 「${item.title}」をPNG楽譜画像として保存しました`);
          } else if (act === 'dup') {
            const copyScore = GT.clone(item.score);
            copyScore.title = (copyScore.title || '無題のスコア') + ' (コピー)';
            await GT.Cloud.saveScore(copyScore, item.viewMode || state.view.mode, true);
            await renderLibraryGrid(($('lib-search') && $('lib-search').value) || '');
            toast('楽譜を複製しました');
          } else if (act === 'del') {
            await GT.Cloud.deleteScore(id);
            await renderLibraryGrid(($('lib-search') && $('lib-search').value) || '');
            toast('楽譜を一覧から削除しました');
          }
        });
      });
    });
  }

  async function openLibraryModal() {
    // 開く前に現在の楽譜も最新状態でクラウド保管庫へ自動同期しておく
    if (GT.Cloud && state.score) {
      await GT.Cloud.saveScore(state.score, state.view.mode, false);
    }
    const back = $('library-backdrop');
    if (!back) return;
    back.classList.remove('hidden');
    await renderLibraryGrid(($('lib-search') && $('lib-search').value) || '');
  }

  function closeLibraryModal() {
    const back = $('library-backdrop');
    if (back) back.classList.add('hidden');
  }

  function setViewOnlyMode(on) {
    state.view.viewOnly = !!on;
    document.body.classList.toggle('view-only-mode', state.view.viewOnly);
    const btn = $('btn-view-mode');
    if (btn) {
      btn.classList.toggle('active', state.view.viewOnly);
      btn.textContent = state.view.viewOnly ? '✏ 編集に戻る' : '👁 楽譜閲覧';
    }
    renderOverlayOnly();
  }

  function openVisualExportModal() {
    const html = `
      <div class="help-grid">
        <p style="margin:0 0 6px;color:#cbd5e1;">
          JSONコードではなく、<b>制作時の楽譜デザインのままGoogleドライブやPCで見られる形式</b>で保存します。<br>
          （Windowsでは保存先ダイアログで任意のフォルダやGoogleドライブを直接選択できます）
        </p>
        <button type="button" class="btn primary" id="exp-opt-pdf" style="height:auto;padding:10px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>🖨 高精細・余白最小 PDF 楽譜ファイルとして直接保存 (.pdf) 【おすすめ】</b><br>
            <span style="font-size:11px;opacity:0.9;">余白を極限まで減らし、A4用紙いっぱいに大きく見やすい譜面を配置したPDFファイルを直接保存します。</span>
          </div>
        </button>
        <button type="button" class="btn" id="exp-opt-html" style="height:auto;padding:10px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>📄 スタンドアロン HTML楽譜ファイル (.score.html)</b><br>
            <span style="font-size:11px;color:#94a3b8;">どのブラウザやGoogleドライブから開いても制作時と100%同じ五線譜＋TAB譜デザインで閲覧・拡大縮小・印刷でき、TabCraftの「開く」で再編集もできます。</span>
          </div>
        </button>
        <button type="button" class="btn" id="exp-opt-png" style="height:auto;padding:10px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>🖼 高画質 PNG 楽譜画像 (.png)</b><br>
            <span style="font-size:11px;color:#94a3b8;">Googleドライブのプレビューやスマホ・SNSで画像としてそのまま楽譜デザインを見られます。</span>
          </div>
        </button>
        <button type="button" class="btn" id="exp-opt-svg" style="height:auto;padding:10px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>📐 ベクター SVG 楽譜画像 (.svg)（再編集データ内蔵）</b><br>
            <span style="font-size:11px;color:#94a3b8;">どれだけ拡大しても劣化しない楽譜画像ファイルです。TabCraftの「開く」から再編集も可能です。</span>
          </div>
        </button>
        <button type="button" class="btn" id="exp-opt-print" style="height:auto;padding:10px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>🖨 プリンターで印刷（余白なしフル幅レイアウト）</b><br>
            <span style="font-size:11px;color:#94a3b8;">Windowsの印刷ダイアログを開いて、紙への直接印刷やPDF出力を行います。</span>
          </div>
        </button>
      </div>
    `;
    openModal('📤 制作時の楽譜デザインのまま保存（PDF / Googleドライブ / PC）', html, () => true);
    setTimeout(() => {
      const bind = (id, fn) => {
        const el = $(id);
        if (el) el.addEventListener('click', async () => {
          $('modal-backdrop').classList.add('hidden');
          await fn();
        });
      };
      bind('exp-opt-pdf', async () => {
        const ok = await GT.Cloud.exportVisualPdf(state.score, state.view.mode);
        if (ok) toast('🖨 余白最小・フル幅のPDF楽譜ファイル (.pdf) を保存しました');
      });
      bind('exp-opt-html', async () => {
        const ok = await GT.Cloud.exportVisualHtml(state.score, state.view.mode, true);
        if (ok) toast('📄 楽譜デザインのまま見られるHTML楽譜ファイル (.score.html) を保存しました');
      });
      bind('exp-opt-png', async () => {
        const ok = await GT.Cloud.exportVisualPng(state.score, state.view.mode);
        if (ok) toast('🖼 高画質PNG楽譜画像 (.png) を保存しました');
      });
      bind('exp-opt-svg', async () => {
        const ok = await GT.Cloud.exportVisualSvg(state.score, state.view.mode);
        if (ok) toast('📐 SVG楽譜画像 (.svg) を保存しました');
      });
      bind('exp-opt-print', async () => {
        window.print();
      });
    }, 0);
  }

  function importScoreFile(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const obj = GT.Cloud ? GT.Cloud.parseImportedFile(reader.result) : JSON.parse(reader.result);
        snapshot();
        state.score = GT.prepare(obj);
        state.cur = { mi: 0, tick: 0, s: 1 };
        state.sel = [];
        fullRender();
        if (GT.Cloud) await saveToCloudLibrary(false);
        toast('楽譜ファイルを読み込みました');
      } catch (err) {
        toast('楽譜ファイルの読み込みに失敗しました');
      }
    };
    reader.readAsText(file);
  }

  /* ---------- 再生コントロール ---------- */
  function togglePlay(fromStart) {
    const playBtn = $('btn-play');
    if (A.isPlaying()) {
      A.stop();
      return;
    }
    if (!A.hasPlayableNotesFrom(state.score, 0, 0) && !A.getMetro()) {
      toast('再生する音符がありません（数字キーや和音バーで音符を入力してください）');
      return;
    }
    let startMi = fromStart ? 0 : state.cur.mi;
    let startBi = fromStart ? 0 : Math.max(0, GT.beatAt(state.score.measures[startMi], state.cur.tick));
    if (!fromStart && state.sel && state.sel.length > 1) {
      startMi = state.sel[0].mi;
      startBi = state.sel[0].bi;
    }
    // カーソル位置（入力直後の自動送り先など）以降に音符が1つもない場合は、自動的に曲の先頭から再生する
    if (!fromStart && !A.hasPlayableNotesFrom(state.score, startMi, startBi)) {
      startMi = 0;
      startBi = 0;
    }
    if (playBtn) playBtn.classList.add('playing');
    let lastMainSysKey = '';
    A.play(
      state.score,
      startMi,
      startBi,
      (mi, bi) => {
        state.playPos = { mi, bi };
        renderOverlayOnly();
        if (state.L && state.L.ms && state.L.ms[mi]) {
          const sys = state.L.systems[state.L.ms[mi].sys];
          const sysKey = sys ? `${sys.page}:${sys.idx}` : '';
          if (sysKey && sysKey !== lastMainSysKey) {
            lastMainSysKey = sysKey;
            scrollPlaySystemToFirstRow($('workspace'), state.L, mi);
          }
        }
      },
      () => {
        state.playPos = null;
        if (playBtn) playBtn.classList.remove('playing');
        renderOverlayOnly();
      }
    );
  }

  /* ---------- トースト通知 ---------- */
  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }
  GT.toast = toast;

  /* ---------- キーボードショートカット ---------- */
  function onKeyDown(e) {
    if ($('practice-backdrop') && !$('practice-backdrop').classList.contains('hidden')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePracticePopup();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePracticePlay();
      } else if (e.key === 'ArrowLeft' || e.key === '-') {
        e.preventDefault();
        applyPracticeSpeed((A.getSpeed ? A.getSpeed() : 1.0) - 0.05, true);
      } else if (e.key === 'ArrowRight' || e.key === '+' || e.key === '=') {
        e.preventDefault();
        applyPracticeSpeed((A.getSpeed ? A.getSpeed() : 1.0) + 0.05, true);
      }
      return;
    }
    if ($('library-backdrop') && !$('library-backdrop').classList.contains('hidden')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeLibraryModal();
      }
      return;
    }
    if ($('modal-backdrop') && !$('modal-backdrop').classList.contains('hidden')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        $('modal-backdrop').classList.add('hidden');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const okBtn = $('modal-ok');
        if (okBtn && typeof okBtn.onclick === 'function') okBtn.onclick();
      }
      return;
    }
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      const tupPop = $('tuplet-popover');
      if (tupPop && !tupPop.classList.contains('hidden')) {
        e.preventDefault();
        closeTupletPopover();
        return;
      }
      if (state.view.viewOnly) {
        setViewOnlyMode(false);
        return;
      }
      clearSelection();
      renderOverlayOnly();
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); return; }
      if (k === 'c') { e.preventDefault(); copySelection(); return; }
      if (k === 'x') { e.preventDefault(); cutSelection(); return; }
      if (k === 'v') { e.preventDefault(); pasteAtCursor(); return; }
      if (k === 'a') { e.preventDefault(); selectMeasureOrAll(); return; }
      if (k === 's') { e.preventDefault(); saveToCloudLibrary(false); return; }
      return;
    }

    if (e.key >= '0' && e.key <= '9' && !e.altKey) {
      e.preventDefault();
      handleDigitKey(e.key);
      return;
    }

    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        moveCursorHoriz(1, true, e.shiftKey);
        renderOverlayOnly();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        moveCursorHoriz(-1, true, e.shiftKey);
        renderOverlayOnly();
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveCursorString(-1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        moveCursorString(1);
        break;
      case ' ':
        e.preventDefault();
        togglePlay(e.shiftKey);
        break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        deleteAtCursor(e.shiftKey);
        break;
      case 'w':
      case 'W':
        e.preventDefault();
        addPowerChordToCurrentBeat();
        break;
      case 'r':
      case 'R':
        e.preventDefault();
        turnIntoRest();
        break;
      case '.':
        e.preventDefault();
        toggleDot();
        break;
      case '/':
        e.preventDefault();
        toggleTupletAction();
        break;
      case '+':
      case '=': {
        e.preventDefault();
        const idx = GT.DUR_VALUES.indexOf(state.dur.value);
        if (idx > 0) setDurationValue(GT.DUR_VALUES[idx - 1]);
        break;
      }
      case '-': {
        e.preventDefault();
        const idx = GT.DUR_VALUES.indexOf(state.dur.value);
        if (idx >= 0 && idx < GT.DUR_VALUES.length - 1) setDurationValue(GT.DUR_VALUES[idx + 1]);
        break;
      }
      case 'h':
      case 'H':
        e.preventDefault();
        TECH_ACTIONS.hp();
        break;
      case 's':
      case 'S':
        e.preventDefault();
        if (e.shiftKey) TECH_ACTIONS.slideShift();
        else TECH_ACTIONS.slideLegato();
        break;
      case 'b':
      case 'B':
        e.preventDefault();
        openBendModal();
        break;
      case 'v':
      case 'V':
        e.preventDefault();
        if (e.shiftKey) TECH_ACTIONS.wideVib();
        else TECH_ACTIONS.vib();
        break;
      case 't':
      case 'T':
        e.preventDefault();
        TECH_ACTIONS.tap();
        break;
      case 'x':
      case 'X':
        e.preventDefault();
        TECH_ACTIONS.dead();
        break;
      case 'g':
      case 'G':
        e.preventDefault();
        TECH_ACTIONS.ghost();
        break;
      case 'n':
      case 'N':
        e.preventDefault();
        TECH_ACTIONS.harmN();
        break;
      case 'p':
      case 'P':
        e.preventDefault();
        TECH_ACTIONS.pm();
        break;
      case 'l':
      case 'L':
        e.preventDefault();
        if (e.shiftKey) TECH_ACTIONS.tie();
        else TECH_ACTIONS.lr();
        break;
      case 'c':
      case 'C':
        e.preventDefault();
        openChordModal({ fromChordLane: true });
        break;
      case 'm':
      case 'M':
        e.preventDefault();
        openMemoModal();
        break;
    }
  }

  /* ---------- イベント結線と初期化 ---------- */
  function bindUI() {
    document.addEventListener('keydown', onKeyDown);

    buildQuickChordBar();
    const powerBtn = $('btn-power-chord');
    if (powerBtn) powerBtn.addEventListener('click', addPowerChordToCurrentBeat);

    document.querySelectorAll('[data-dur]').forEach(btn => {
      btn.addEventListener('click', () => setDurationValue(parseInt(btn.getAttribute('data-dur'), 10)));
    });
    $('btn-dot').addEventListener('click', toggleDot);
    $('btn-tuplet').addEventListener('click', toggleTupletAction);
    $('btn-rest').addEventListener('click', turnIntoRest);
    $('btn-del-note').addEventListener('click', () => deleteAtCursor(false));
    $('btn-del-beat').addEventListener('click', () => deleteAtCursor(true));
    $('btn-auto-adv').addEventListener('click', () => {
      state.autoAdv = !state.autoAdv;
      updateToolbarUI();
      toast(state.autoAdv ? '入力後の自動カーソル送りをONにしました' : '自動カーソル送りをOFFにしました（和音入力向き）');
    });
    const chordTopBtn = $('btn-chord-top');
    if (chordTopBtn) chordTopBtn.addEventListener('click', () => openChordModal({ fromChordLane: true }));
    const memoTopBtn = $('btn-memo-top');
    if (memoTopBtn) memoTopBtn.addEventListener('click', openMemoModal);
    const pitchTopBtn = $('btn-pitch-top');
    if (pitchTopBtn) pitchTopBtn.addEventListener('click', openPitchShiftModal);
    const pracTopBtn = $('btn-practice-top');
    if (pracTopBtn) pracTopBtn.addEventListener('click', openAddPracticeModal);
    const pracListTopBtn = $('btn-practice-list-top');
    if (pracListTopBtn) pracListTopBtn.addEventListener('click', openPracticeListModal);
    const pracAddBtn = $('btn-practice-add');
    if (pracAddBtn) pracAddBtn.addEventListener('click', openAddPracticeModal);
    const pracListBtn = $('btn-practice-list');
    if (pracListBtn) pracListBtn.addEventListener('click', openPracticeListModal);

    // 集中練習ポップアップのイベント結線
    const pracBack = $('practice-backdrop');
    if (pracBack) {
      pracBack.addEventListener('click', e => {
        if (e.target === pracBack) closePracticePopup();
      });
    }
    const pracCloseBtn = $('prac-btn-close');
    if (pracCloseBtn) pracCloseBtn.addEventListener('click', closePracticePopup);
    const pracToListBtn = $('prac-btn-to-list');
    if (pracToListBtn) {
      pracToListBtn.addEventListener('click', () => {
        closePracticePopup();
        openPracticeListModal();
      });
    }
    const pracPlayBtn = $('prac-btn-play');
    if (pracPlayBtn) pracPlayBtn.addEventListener('click', togglePracticePlay);
    const pracMetroBtn = $('prac-btn-metro');
    if (pracMetroBtn) {
      pracMetroBtn.addEventListener('click', () => {
        const next = !A.getMetro();
        A.setMetro(next);
        updateToolbarUI();
        toast(next ? '⏱ 4分音符メトロノームを ON にしました' : '⏱ メトロノームを OFF にしました');
      });
    }
    const pracSlider = $('prac-speed-slider');
    if (pracSlider) {
      pracSlider.addEventListener('input', e => applyPracticeSpeed(e.target.value, false));
      pracSlider.addEventListener('change', e => applyPracticeSpeed(e.target.value, true));
      const spdPanel = pracSlider.closest('.prac-speed-panel');
      if (spdPanel) {
        spdPanel.addEventListener('wheel', e => {
          e.preventDefault();
          const cur = A.getSpeed ? A.getSpeed() : 1.0;
          applyPracticeSpeed(cur + (e.deltaY < 0 ? 0.05 : -0.05), true);
        }, { passive: false });
      }
    }
    const pracDownBtn = $('prac-speed-down');
    if (pracDownBtn) {
      pracDownBtn.addEventListener('click', () => {
        const cur = A.getSpeed ? A.getSpeed() : 1.0;
        applyPracticeSpeed(cur - 0.05, true);
      });
    }
    const pracUpBtn = $('prac-speed-up');
    if (pracUpBtn) {
      pracUpBtn.addEventListener('click', () => {
        const cur = A.getSpeed ? A.getSpeed() : 1.0;
        applyPracticeSpeed(cur + 0.05, true);
      });
    }
    const pracResetBtn = $('prac-speed-reset');
    if (pracResetBtn) {
      pracResetBtn.addEventListener('click', () => applyPracticeSpeed(1.0, true));
    }
    document.querySelectorAll('.prac-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = parseFloat(btn.getAttribute('data-spd')) || 1.0;
        applyPracticeSpeed(v, true);
      });
    });

    const techMap = [
      ['tech-hp', TECH_ACTIONS.hp],
      ['tech-slide-legato', TECH_ACTIONS.slideLegato],
      ['tech-slide-shift', TECH_ACTIONS.slideShift],
      ['tech-slide-in', TECH_ACTIONS.slideInBelow],
      ['tech-slide-out', TECH_ACTIONS.slideOutDown],
      ['tech-bend', openBendModal],
      ['tech-vib', TECH_ACTIONS.vib],
      ['tech-wvib', TECH_ACTIONS.wideVib],
      ['tech-tap', TECH_ACTIONS.tap],
      ['tech-dead', TECH_ACTIONS.dead],
      ['tech-ghost', TECH_ACTIONS.ghost],
      ['tech-harm-n', TECH_ACTIONS.harmN],
      ['tech-harm-a', TECH_ACTIONS.harmA],
      ['tech-tie', TECH_ACTIONS.tie],
      ['tech-pm', TECH_ACTIONS.pm],
      ['tech-lr', TECH_ACTIONS.lr],
      ['tech-accent', TECH_ACTIONS.accent],
      ['tech-haccent', TECH_ACTIONS.haccent],
      ['tech-stacc', TECH_ACTIONS.stacc],
      ['tech-stroke-down', TECH_ACTIONS.strokeDown],
      ['tech-stroke-up', TECH_ACTIONS.strokeUp],
      ['tech-arp-up', TECH_ACTIONS.arpUp],
      ['tech-arp-down', TECH_ACTIONS.arpDown],
      ['tech-trem', TECH_ACTIONS.trem],
    ];
    techMap.forEach(([id, fn]) => {
      const el = $(id);
      if (el) el.addEventListener('click', fn);
    });

    $('bar-add-after').addEventListener('click', () => insertMeasure(true));
    $('bar-add-before').addEventListener('click', () => insertMeasure(false));
    $('bar-dup').addEventListener('click', duplicateCurrentMeasure);
    $('bar-clear').addEventListener('click', clearCurrentMeasure);
    $('bar-del').addEventListener('click', deleteCurrentMeasure);
    $('bar-sel-measure').addEventListener('click', selectMeasureOrAll);
    $('bar-copy').addEventListener('click', copySelection);
    $('bar-cut').addEventListener('click', cutSelection);
    $('bar-paste').addEventListener('click', pasteAtCursor);
    const resetWBtn = $('bar-reset-width');
    if (resetWBtn) resetWBtn.addEventListener('click', resetAllMeasureWidths);

    $('bar-rep-start').addEventListener('click', () => {
      snapshot();
      const m = state.score.measures[state.cur.mi];
      m.repStart = !m.repStart;
      fullRender();
    });
    $('bar-rep-end').addEventListener('click', () => {
      snapshot();
      const m = state.score.measures[state.cur.mi];
      m.repEnd = m.repEnd ? 0 : 2;
      fullRender();
    });
    $('btn-timesig').addEventListener('click', openTimeSigModal);
    $('btn-chord').addEventListener('click', openChordModal);
    $('btn-section').addEventListener('click', openSectionTextModal);
    $('btn-score-meta').addEventListener('click', openScoreMetaModal);

    $('btn-play').addEventListener('click', () => togglePlay(false));
    $('btn-play-start').addEventListener('click', () => togglePlay(true));
    $('btn-stop').addEventListener('click', () => A.stop());
    $('btn-loop').addEventListener('click', () => {
      A.setLoop(!A.getLoop());
      updateToolbarUI();
    });
    $('btn-metro').addEventListener('click', () => {
      const next = !A.getMetro();
      A.setMetro(next);
      updateToolbarUI();
      toast(next ? '⏱ 4分音符メトロノームを ON にしました' : '⏱ メトロノームを OFF にしました');
    });
    $('input-bpm').addEventListener('change', e => {
      const v = Math.max(30, Math.min(280, parseInt(e.target.value, 10) || 100));
      snapshot();
      state.score.tempo = v;
      fullRender();
    });

    const speedSel = $('select-play-speed');
    if (speedSel) {
      const applyPlaySpeed = (spd, finalize) => {
        const clamped = Math.max(0.25, Math.min(2.0, Math.round((parseFloat(spd) || 1.0) * 20) / 20));
        if (A.setSpeed) A.setSpeed(clamped);
        updateToolbarUI();
        updateStatusBar();
        if (finalize) {
          if (A.isPlaying()) {
            const curMi = state.playPos ? state.playPos.mi : state.cur.mi;
            const curBi = state.playPos ? state.playPos.bi : 0;
            A.stop(true);
            state.cur.mi = curMi;
            const st = GT.starts(state.score.measures[curMi] || state.score.measures[0]);
            state.cur.tick = st[curBi] || 0;
            togglePlay(false);
          }
          const spdLabel = clamped.toFixed(2);
          toast(Math.abs(clamped - 1) < 0.01 ? '⏩ 再生速度を ×1.00 (標準) に戻しました（BPM設定はそのまま）' : `⏩ 再生速度を ×${spdLabel}（実効BPM: ${Math.round((state.score.tempo || 100) * clamped)}）に変更しました`);
        }
      };
      speedSel.addEventListener('input', e => applyPlaySpeed(e.target.value, false));
      speedSel.addEventListener('change', e => applyPlaySpeed(e.target.value, true));
      const speedResetBtn = $('btn-speed-reset');
      if (speedResetBtn) {
        speedResetBtn.addEventListener('click', () => {
          speedSel.value = '1';
          applyPlaySpeed(1.0, true);
        });
      }
      const speedBox = speedSel.closest('.speed-box');
      if (speedBox) {
        speedBox.addEventListener('wheel', e => {
          e.preventDefault();
          const cur = A.getSpeed ? A.getSpeed() : 1.0;
          const next = cur + (e.deltaY < 0 ? 0.05 : -0.05);
          applyPlaySpeed(next, true);
        }, { passive: false });
      }
    }

    const pitchSel = $('select-pitch-shift');
    if (pitchSel) {
      pitchSel.addEventListener('change', e => {
        const ps = parseInt(e.target.value, 10) || 0;
        snapshot();
        state.score.pitchShift = ps;
        if (A.setPitchShift) A.setPitchShift(ps);
        fullRender();
        if (A.isPlaying()) {
          const curMi = state.playPos ? state.playPos.mi : state.cur.mi;
          const curBi = state.playPos ? state.playPos.bi : 0;
          A.stop(true);
          state.cur.mi = curMi;
          const st = GT.starts(state.score.measures[curMi] || state.score.measures[0]);
          state.cur.tick = st[curBi] || 0;
          togglePlay(false);
        }
        toast(ps === 0 ? '🎚 ピッチシフトを ±0 (原曲キー) に戻しました' : `🎚 再生ピッチを ${ps > 0 ? '+' + ps : ps} 半音シフトしました`);
      });
    }

    const tuningSel = $('select-tuning');
    GT.TUNINGS.forEach(t => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      tuningSel.appendChild(opt);
    });
    tuningSel.addEventListener('change', () => {
      const t = GT.TUNINGS.find(x => x.id === tuningSel.value);
      if (!t) return;
      snapshot();
      state.score.tuningId = t.id;
      state.score.tuning = t.notes.slice();
      GT.prepare(state.score);
      clampCursor();
      fullRender();
    });

    const capoSel = $('select-capo');
    for (let c = 0; c <= 12; c++) {
      const opt = document.createElement('option');
      opt.value = String(c);
      opt.textContent = c === 0 ? 'カポなし' : `Capo ${c}F`;
      capoSel.appendChild(opt);
    }
    capoSel.addEventListener('change', () => {
      snapshot();
      state.score.capo = parseInt(capoSel.value, 10) || 0;
      fullRender();
    });

    $('select-view').addEventListener('change', e => {
      state.view.mode = e.target.value;
      if (state.view.mode !== 'tab') state.lastStdMode = state.view.mode;
      fullRender();
    });
    const toggleStdBtn = $('btn-toggle-std');
    if (toggleStdBtn) {
      toggleStdBtn.addEventListener('click', () => {
        if (state.view.mode === 'tab') {
          state.view.mode = state.lastStdMode || 'both';
          toast('🎼 五線譜を表示しました');
        } else {
          state.lastStdMode = state.view.mode;
          state.view.mode = 'tab';
          toast('🎼 五線譜を非表示にしました（TAB譜のみ表示）');
        }
        fullRender();
      });
    }
    $('btn-fretboard').addEventListener('click', () => {
      state.view.fretboard = !state.view.fretboard;
      updateToolbarUI();
      renderFretboard();
    });
    $('btn-zoom-in').addEventListener('click', () => {
      state.view.zoom = Math.min(1.5, Math.round((state.view.zoom + 0.1) * 10) / 10);
      fullRender();
    });
    $('btn-zoom-out').addEventListener('click', () => {
      state.view.zoom = Math.max(0.6, Math.round((state.view.zoom - 0.1) * 10) / 10);
      fullRender();
    });

    $('btn-undo').addEventListener('click', undo);
    $('btn-redo').addEventListener('click', redo);
    $('btn-new').addEventListener('click', () => {
      snapshot();
      state.score = GT.newScore();
      state.cur = { mi: 0, tick: 0, s: 1 };
      state.sel = [];
      fullRender();
      toast('新規スコアを作成しました');
    });
    $('select-sample').addEventListener('change', e => {
      const key = e.target.value;
      if (!key || !GT.SAMPLES[key]) return;
      snapshot();
      state.score = GT.SAMPLES[key]();
      state.cur = { mi: 0, tick: 0, s: 1 };
      state.sel = [];
      e.target.value = '';
      fullRender();
      toast('サンプルスコアを読み込みました');
    });
    $('btn-save').addEventListener('click', () => saveToCloudLibrary(false));
    const libBtn = $('btn-library');
    if (libBtn) libBtn.addEventListener('click', openLibraryModal);
    const expBtn = $('btn-export-visual');
    if (expBtn) expBtn.addEventListener('click', openVisualExportModal);
    const viewBtn = $('btn-view-mode');
    if (viewBtn) viewBtn.addEventListener('click', () => setViewOnlyMode(!state.view.viewOnly));
    const instBtn = $('btn-install-app');
    if (instBtn) instBtn.addEventListener('click', openDesktopAppModal);

    const libClose = $('library-close');
    if (libClose) libClose.addEventListener('click', closeLibraryModal);
    const libBack = $('library-backdrop');
    if (libBack) {
      libBack.addEventListener('click', e => {
        if (e.target === libBack) closeLibraryModal();
      });
    }
    const libSaveCur = $('lib-save-current');
    if (libSaveCur) libSaveCur.addEventListener('click', () => saveToCloudLibrary(false));
    const libSaveNew = $('lib-save-as-new');
    if (libSaveNew) libSaveNew.addEventListener('click', () => saveToCloudLibrary(true));
    const libSyncNow = $('lib-sync-now');
    if (libSyncNow) libSyncNow.addEventListener('click', () => syncCloudNow(true));
    const libSearch = $('lib-search');
    if (libSearch) libSearch.addEventListener('input', e => renderLibraryGrid(e.target.value));

    const libExpHtml = $('lib-exp-html');
    if (libExpHtml) libExpHtml.addEventListener('click', async () => {
      const ok = await GT.Cloud.exportVisualHtml(state.score, state.view.mode, true);
      if (ok) toast('📄 HTML楽譜デザインファイル (.score.html) を保存しました');
    });
    const libExpPng = $('lib-exp-png');
    if (libExpPng) libExpPng.addEventListener('click', async () => {
      const ok = await GT.Cloud.exportVisualPng(state.score, state.view.mode);
      if (ok) toast('🖼 高画質PNG楽譜画像 (.png) を保存しました');
    });
    const libExpSvg = $('lib-exp-svg');
    if (libExpSvg) libExpSvg.addEventListener('click', async () => {
      const ok = await GT.Cloud.exportVisualSvg(state.score, state.view.mode);
      if (ok) toast('📐 SVG楽譜画像 (.svg) を保存しました');
    });
    const libExpPdf = $('lib-exp-pdf');
    if (libExpPdf) libExpPdf.addEventListener('click', async () => {
      const ok = await GT.Cloud.exportVisualPdf(state.score, state.view.mode);
      if (ok) toast('🖨 余白最小・フル幅のPDF楽譜ファイル (.pdf) を保存しました');
    });

    $('btn-open').addEventListener('click', () => $('file-input').click());
    $('file-input').addEventListener('change', e => {
      if (e.target.files && e.target.files[0]) importScoreFile(e.target.files[0]);
      e.target.value = '';
    });
    $('btn-print').addEventListener('click', async () => {
      if (GT.Cloud && GT.Cloud.exportVisualPdf) {
        const ok = await GT.Cloud.exportVisualPdf(state.score, state.view.mode);
        if (ok) toast('🖨 余白最小・フル幅のPDF楽譜ファイル (.pdf) を保存しました');
      } else {
        window.print();
      }
    });
    $('btn-help').addEventListener('click', () => {
      openModal(
        'TabCraft クイックガイド',
        `<div class="help-grid">
          <div><b>🔄 ブラウザ版 ⇔ PCアプリ版 自動クラウド同期</b><br>
            ・ブラウザ版で保存・編集した楽譜と、PCデスクトップアプリ版（<code>TabCraft.exe</code>）の<b>「📂 制作した楽譜一覧（クラウド保管庫）」および現在編集中の楽譜は自動的にリアルタイム同期</b>されます。</div>
          <div><b>📂 制作した楽譜一覧（クラウド保管庫）＆ 楽譜デザインのまま保存</b><br>
            ・画面上部の <b>「☁ 保存 (Ctrl+S)」</b> を押すと、アプリ内の<b>「📂 制作した楽譜一覧」</b>に楽譜プレビュー付きで即座に保存・同期されます。<br>
            ・<b>「📤 ドライブ・画像保存」</b> から <b>HTML楽譜 (.score.html)</b> や <b>PNG/SVG楽譜画像</b> として保存すれば、Googleドライブやブラウザで<b>制作時の楽譜デザインのまま</b>いつでも閲覧でき、TabCraftで再編集も可能です。</div>
          <div><b>↔ 小節の線をドラッグして小節幅を自由調節 ＆ ダブルクリックで6弦一括選択</b><br>
            ・各小節の右端にある<b>小節線（縦線）を左右にドラッグ</b>すると、小節の幅を自在に伸縮できます。<br>
            ・TAB譜の拍を<b>ダブルクリック</b>すると<b>6弦すべてを一括選択</b>でき、<code>Backspace</code> / <code>Delete</code> で一括削除や奏法の一括適用が可能です。</div>
          <div><b>🎸 和音の即入力（3つの方法）</b><br>
            1. <b>クイック和音バー</b>: 画面上部の <code>C</code> <code>G</code> <code>Am</code> <code>Em7</code> 等を1クリックするだけで6弦分の押さえ方＋コード名が即座に入ります。<br>
            2. <b>パワーコード一発生成</b>: ルート音を1つ置いて <code>W</code> キー（または <code>⚡+Power和音</code>）を押すと5度＋オクターブが即座に重なります。<br>
            3. <b>上下矢印＋数字キー / 指板クリック</b>: 同じ拍で別弦に数字を打つか指板をクリックするとそのまま和音になります。</div>
        </div>`,
        () => true
      );
    });

    // 連符ドロップダウンメニュー (#tuplet-popover) のイベント結線
    const tupPop = $('tuplet-popover');
    if (tupPop) {
      const tupClose = $('tup-pop-close');
      if (tupClose) tupClose.addEventListener('click', closeTupletPopover);
      const tupClear = $('btn-tup-clear');
      if (tupClear) tupClear.addEventListener('click', clearTupletAtCursor);

      tupPop.querySelectorAll('.tup-preset-btn').forEach(pbtn => {
        pbtn.addEventListener('click', () => {
          const n = parseInt(pbtn.getAttribute('data-tup-n'), 10) || 3;
          const beats = parseFloat(pbtn.getAttribute('data-tup-beats')) || 1;
          applyTupletWithSpec(n, beats);
        });
      });

      const beatsSel = $('tup-custom-beats-sel');
      const beatsNum = $('tup-custom-beats-num');
      const countInp = $('tup-custom-count');
      if (beatsSel && beatsNum) {
        beatsSel.addEventListener('change', () => {
          if (beatsSel.value !== 'custom') {
            beatsNum.value = beatsSel.value;
          } else {
            beatsNum.focus();
            beatsNum.select();
          }
        });
        beatsNum.addEventListener('input', () => {
          const v = parseFloat(beatsNum.value);
          const matchOpt = Array.from(beatsSel.options).find(o => Math.abs(parseFloat(o.value) - v) < 0.01);
          beatsSel.value = matchOpt ? matchOpt.value : 'custom';
        });
      }
      const decBtn = $('tup-count-dec');
      if (decBtn && countInp) {
        decBtn.addEventListener('click', () => {
          countInp.value = String(Math.max(2, (parseInt(countInp.value, 10) || 3) - 1));
        });
      }
      const incBtn = $('tup-count-inc');
      if (incBtn && countInp) {
        incBtn.addEventListener('click', () => {
          countInp.value = String(Math.min(24, (parseInt(countInp.value, 10) || 3) + 1));
        });
      }
      const applyCustomBtn = $('btn-tup-apply-custom');
      if (applyCustomBtn) {
        applyCustomBtn.addEventListener('click', () => {
          const beats = beatsNum ? parseFloat(beatsNum.value) || 1 : 1;
          const cnt = countInp ? parseInt(countInp.value, 10) || 3 : 3;
          applyTupletWithSpec(cnt, beats);
        });
      }

      document.addEventListener('pointerdown', e => {
        if (tupPop.classList.contains('hidden')) return;
        const tupBtn = $('btn-tuplet');
        if (!tupPop.contains(e.target) && (!tupBtn || !tupBtn.contains(e.target))) {
          closeTupletPopover();
        }
      });
    }

    initButtonUsageTooltips();
  }

  /* ---------- ボタン使用法ガイドツールチップ（カーソルを置くと機能と操作手順を表示） ---------- */
  const BUTTON_USAGE_GUIDE = {
    'btn-dot': {
      title: '付点音符 (Dotted Note)',
      kbd: '. キー',
      desc: '音符・休符の長さを通常の 1.5倍 に伸ばします（例: 付点4分音符 ＝ 4分音符＋8分音符分の長さ）。',
      how: '入力済みの音符にカーソルを合わせて押すか、先にONにしてからTAB譜へ数字を入力します。',
    },
    'btn-tuplet': {
      title: '連符メニュー（3連・5連・6連・7連・カスタム連符）',
      kbd: '/ キー',
      desc: '1拍や任意の拍数の中に、3個・5個・6個・7個など指定した数の音符を均等に詰め込む連符を作ります。',
      how: 'クリックすると下にメニューが開きます。3連符・5連符などの定番連符を選ぶか、「何拍に何個詰め込むか」を指定して作成してください。',
    },
    'btn-rest': {
      title: '休符にする (Rest)',
      kbd: 'R キー',
      desc: 'カーソル位置の音符を消して休符にします。',
      how: '音符の上で押すと休符に変わり、すでに休符の位置で押すと次の拍へカーソルが進みます。',
    },
    'tech-tie': {
      title: 'タイ (Tie / 音を繋げて伸ばす)',
      kbd: 'Shift + L',
      desc: '隣り合う同じフレットの音符同士を弧線で繋ぎ、2つ目の音を弾き直さずに1つの長い音として伸ばします。',
      how: '同じフレット番号を2拍続けて入力し、後ろ側の拍にカーソルを合わせて押します。',
    },
    'btn-auto-adv': {
      title: '自動カーソル送り (Auto Advance)',
      kbd: '',
      desc: '数字キーでフレット番号を入力したあと、自動的にカーソルを右（次の拍）へ進める機能です。',
      how: '単音リフやメロディを素早く連続入力するときはON、1つの拍に複数弦の和音を重ねるときはOFFにします。',
    },
    'tech-hp': {
      title: 'ハンマリング / プリング (Hammer-on / Pull-off)',
      kbd: 'H キー',
      desc: '右手はピッキングせず、左手の指で弦を叩く(H)・または引っ掻いて離す(P)ことで次の音を滑らかに鳴らすレガート奏法です。',
      how: '同じ弦に2つ並んだ音符のうち、「手前の音符」にカーソルを合わせて押してください（次の音との高低で H / P を自動判別します）。',
    },
    'tech-slide-legato': {
      title: 'レガート・スライド (Legato Slide)',
      kbd: 'S キー',
      desc: '弦を押さえた指をそのまま次のフレットへ滑らせて移動し、移動先の音はピッキングせずに鳴らす奏法です。',
      how: 'スライドを始める「手前の音符」にカーソルを合わせて押します（斜線＋スラー曲線が付きます）。',
    },
    'tech-slide-shift': {
      title: 'シフト・スライド (Shift Slide)',
      kbd: 'Shift + S',
      desc: '指を滑らせてフレット移動したあと、到着した移動先の音もピッキングして鳴らすスライド奏法です。',
      how: 'スライドを始める「手前の音符」にカーソルを合わせて押します（斜線のみが付きます）。',
    },
    'tech-slide-in': {
      title: 'スライド・イン (Slide In / 下から滑り込む)',
      kbd: '',
      desc: '明確な開始音を鳴らさず、低いフレット側から素早く指を滑り込ませて目的の音を鳴らす装飾奏法です。',
      how: 'スライド・インをつけたい音符にカーソルを合わせて押します。',
    },
    'tech-slide-out': {
      title: 'スライド・アウト / グリスダウン (Slide Out)',
      kbd: '',
      desc: '音を鳴らしたあと、低音フレット方向へ指を滑らせながら余韻を消していく奏法です。',
      how: 'スライド・アウトをつけたい音符にカーソルを合わせて押します。',
    },
    'tech-bend': {
      title: 'チョーキング / ベンド (Bend / Pre-bend)',
      kbd: 'B キー',
      desc: '弦を押し上げて音程を滑らかに高くする奏法です（半音・1音・クォーター・チョーキング＆リリース・プリベンド対応）。',
      how: '音符にカーソルを合わせて押すと設定画面が開き、上げる音程（1/4音〜2音）と種類を選べます。',
    },
    'tech-vib': {
      title: 'ビブラート (Vibrato)',
      kbd: 'V キー',
      desc: '弦を押さえた指を細かく揺らし、音を綺麗に震わせて伸ばす表現奏法です。',
      how: '揺らしたい音符（またはドラッグ選択した範囲）にカーソルを合わせて押します。',
    },
    'tech-wvib': {
      title: 'ワイド・ビブラート (Wide Vibrato)',
      kbd: 'Shift + V',
      desc: '通常のビブラートよりも大きく激しい揺れ幅で音を揺らすロック・ブルース向けの表現奏法です。',
      how: '強調して揺らしたい音符にカーソルを合わせて押します。',
    },
    'tech-tap': {
      title: 'タッピング / ライトハンド奏法 (Tapping)',
      kbd: 'T キー',
      desc: '右手の指で指板上のフレットを直接叩いて発音する奏法です（譜面に「T」マークが付きます）。',
      how: 'タッピングで鳴らす音符にカーソルを合わせて押します。',
    },
    'tech-pm': {
      title: 'ブリッジミュート / パームミュート (Palm Mute)',
      kbd: 'P キー',
      desc: '右手の手刀部分をブリッジ付近の弦に軽く当て、「ズンズン」と重くタイトにミュートした音を出す奏法です。',
      how: '音符（またはドラッグで範囲選択した複数拍）の上で押すと「P.M. ───」が設定されます。',
    },
    'tech-lr': {
      title: 'レット・リング (Let Ring / 音を伸ばす)',
      kbd: 'L キー',
      desc: '次の拍に移っても弦を押さえた指を離さず、アルペジオや開放弦の余韻を重ねて響かせ続ける指示です。',
      how: '余韻を残したい音符（または選択範囲）にカーソルを合わせて押します。',
    },
    'tech-dead': {
      title: 'ブラッシング / デッドノート (Dead Note)',
      kbd: 'X キー',
      desc: '左手で弦に軽く触れて音程を消し、ピッキングで「チャッ」というパーカッシブなリズム音を出す奏法です（譜面に X が入ります）。',
      how: '入力したい弦・拍にカーソルを合わせて押すと「X」が入力されます。',
    },
    'tech-ghost': {
      title: 'ゴースト・ノート (Ghost Note)',
      kbd: 'G キー',
      desc: '通常の音よりも弱い音量でさりげなく添える装飾音です（フレット番号が ( ) で囲まれます）。',
      how: 'すでに入力されている音符にカーソルを合わせて押します。',
    },
    'tech-harm-n': {
      title: 'ナチュラル・ハーモニクス (Natural Harmonics)',
      kbd: 'N キー',
      desc: '12F・7F・5Fなどのフレット真上の弦に指を軽く触れて弾き、澄んだ倍音（ポーンという音）を鳴らす奏法です。',
      how: '12フレットや7フレットなどの音符を入力し、その音符の上で押します（五線譜がひし形符頭になります）。',
    },
    'tech-harm-a': {
      title: 'アーティフィシャル / ピンチ・ハーモニクス (A.H.)',
      kbd: '',
      desc: 'ピッキング直後に親指の側面を弦に当て、「キュイーン」という鋭い高音倍音を鳴らす奏法です。',
      how: '倍音にしたい音符にカーソルを合わせて押します。',
    },
    'tech-arp-up': {
      title: 'アルペジオ・ストローク（アップ ↑）',
      kbd: '',
      desc: '和音を一気に弾くのではなく、低音弦から高音弦へポロロンと順番にずらして鳴らす波線矢印記号です。',
      how: '複数弦に音が入っている和音の拍にカーソルを合わせて押します。',
    },
    'tech-arp-down': {
      title: 'アルペジオ・ストローク（ダウン ↓）',
      kbd: '',
      desc: '高音弦から低音弦へ向かって1弦ずつ順番にずらして鳴らす波線矢印記号です。',
      how: '複数弦に音が入っている和音の拍にカーソルを合わせて押します。',
    },
    'tech-stroke-down': {
      title: 'ダウン・ピッキング記号 (∏)',
      kbd: '',
      desc: 'ピックを上から下へ振り下ろして弾く（ダウンピッキング）ことを譜面上に明記します。',
      how: '指定したい拍にカーソルを合わせて押します。',
    },
    'tech-stroke-up': {
      title: 'アップ・ピッキング記号 (∨)',
      kbd: '',
      desc: 'ピックを下から上へすくい上げて弾く（アップピッキング）ことを譜面上に明記します。',
      how: '指定したい拍にカーソルを合わせて押します。',
    },
    'tech-accent': {
      title: 'アクセント記号 ( > )',
      kbd: '',
      desc: 'その音符を周囲の音より強く目立たせてピッキングする指示記号です。',
      how: '強調したい音符にカーソルを合わせて押します。',
    },
    'tech-haccent': {
      title: '強アクセント / マルカート ( ^ )',
      kbd: '',
      desc: '通常のアクセントよりもさらに鋭く、アタックを強く強調して弾く指示記号です。',
      how: '強く際立たせたい音符にカーソルを合わせて押します。',
    },
    'tech-stacc': {
      title: 'スタッカート (・)',
      kbd: '',
      desc: '音を本来の長さより短く切って、歯切れよく弾く指示記号です。',
      how: '短く切りたい音符にカーソルを合わせて押します。',
    },
    'tech-trem': {
      title: 'トレモロ・ピッキング (Tremolo Picking)',
      kbd: '',
      desc: '同じ音をオルタネイトピッキングで小刻みに高速連打して鳴らし続ける奏法です。',
      how: '高速連打したい音符にカーソルを合わせて押します（符幹に3本斜線が付きます）。',
    },
    'btn-power-chord': {
      title: 'パワーコード一発生成 (+5度＆オクターブ)',
      kbd: 'W キー',
      desc: '現在入力されている単音（ルート音）の上に、5度（+2フレット）とオクターブ上の音を自動で重ねてロック定番のパワーコードにします。',
      how: '先に6弦〜2弦にルート音（例: 6弦3フレット）を1つ入力してから、このボタン（または W キー）を押してください。',
    },
    'bar-sel-measure': {
      title: '小節全体 ／ スコア全体の範囲選択',
      kbd: 'Ctrl + A',
      desc: '現在の小節のすべての拍を一括選択します。',
      how: '1回押すと現在の小節全体を選択し、もう一度押すと曲全体を選択します（コピーや一括削除・移調に使えます）。',
    },
    'btn-del-note': {
      title: '音符を削除（休符に戻す）',
      kbd: 'Delete / Backspace',
      desc: '選択中の音符（または範囲選択したすべての音符）を消して休符に戻します。小節の長さ自体は変わりません。',
      how: '消したい音符の上で押します。拍をダブルクリックして6弦一括選択してから押すと和音ごと消せます。',
    },
    'btn-del-beat': {
      title: '拍ごと削除して左に詰める',
      kbd: 'Shift + Delete',
      desc: '現在の拍自体を取り除き、後ろにある音符を左（前）へ詰めます（小節末尾には自動で休符が補われます）。',
      how: 'リズムの間隔を詰めたい拍にカーソルを合わせて押します。',
    },
    'bar-rep-start': {
      title: 'リピート開始記号 ( |: )',
      kbd: '',
      desc: '繰り返し（リピート）区間の始まりとなる小節線を設定します。',
      how: '繰り返しの先頭にする小節にカーソルを置いて押します。',
    },
    'bar-rep-end': {
      title: 'リピート終了記号 ( :| )',
      kbd: '',
      desc: '繰り返し区間の終わりを設定します。再生時にもリピート開始小節へ戻って繰り返します。',
      how: '繰り返しの最後にする小節にカーソルを置いて押します。',
    },
    'bar-reset-width': {
      title: '小節幅の自動リセット',
      kbd: '',
      desc: '小節線を左右にドラッグして手動変更した小節幅を、すべて見やすい1段4小節の自動幅に戻します。',
      how: '小節の幅を初期状態に揃えたいときにクリックしてください。',
    },
    'btn-chord-top': {
      title: '小節の上にコードネームを書く',
      kbd: 'C キー',
      desc: '小節の上部に「C」「Am7」「G/B」などのコード進行を表示します。',
      how: 'クリックしてコード名を入力するか、譜面の各小節の上部をダブルクリックしても直接書き込めます。',
    },
    'btn-memo-top': {
      title: '小節メモ・セクション見出しを書く',
      kbd: 'M キー',
      desc: '小節の下部に練習メモや指使いの注意書き、小節先頭に「Intro」「サビ」等のセクション名を追加します。',
      how: 'クリックして入力するか、譜面の各小節の下部をダブルクリックしても直接開けます。',
    },
    'btn-pitch-top': {
      title: '再生ピッチシフト ＆ フレット一括移調',
      kbd: '',
      desc: 'TAB譜の数字を変えずに再生音のキーだけ変える「ピッチシフト」や、フレット番号自体を半音・全音・オクターブ単位で上下させる「一括移調」を行います。',
      how: 'クリックして半音単位の変化量を選択してください（範囲選択中はその範囲だけを移調できます）。',
    },
    'btn-toggle-std': {
      title: '五線譜の表示 ／ 非表示切替',
      kbd: '',
      desc: '五線譜を隠して「TAB譜のみ」のすっきりした表示にするか、「五線譜＋TAB譜」の2段表示にするかを切り替えます。',
      how: 'クリックするたびに五線譜の表示・非表示が即座に切り替わります。',
    },
    'btn-metro': {
      title: '4分音符メトロノーム（クリック音）',
      kbd: '',
      desc: '再生中、4分音符1拍ごとに正確なリズムを刻むメトロノーム音を鳴らします（小節の1拍目は高い音でわかりやすく鳴ります）。',
      how: 'クリックでON / OFFを切り替えられます。再生中にもリアルタイムで切り替え可能です。',
    },
    'prac-btn-metro': {
      title: '集中練習用メトロノーム（4分音符クリック）',
      kbd: '',
      desc: '集中練習のループ再生中、および最後の準備用（空の1小節）の間も4分音符ごとにリズムを刻みます。',
      how: 'クリックでON / OFFを切り替えられます。',
    },
    'btn-speed-reset': {
      title: '再生速度を ×1.00（原曲テンポ）にリセット',
      kbd: '',
      desc: '変更した再生速度倍率を一発で標準速度（×1.00）に戻します。',
      how: '速度スライダーを動かしたあと、元の速度に戻したいときにクリックしてください。',
    },
    'btn-fretboard': {
      title: 'インタラクティブ指板（フレットボード）表示',
      kbd: '',
      desc: '画面下部にギターの指板（0〜24フレット・音名付き）を表示します。',
      how: '指板上のフレットを直接クリックして音符や和音を入力したり、再生中の押弦位置を確認できます。',
    },
    'btn-view-mode': {
      title: '楽譜閲覧モード（編集ツールを隠す）',
      kbd: 'Escで解除',
      desc: '上部の編集パレットやカーソル枠を隠し、完成した楽譜デザインのまま画面いっぱいに表示します。',
      how: '演奏しながら譜面を見たいときに押してください。もう一度押すか Esc キーで編集に戻ります。',
    },
  };

  function getUsageGuideForElement(el) {
    if (!el) return null;
    const id = el.id;
    if (id && BUTTON_USAGE_GUIDE[id]) return BUTTON_USAGE_GUIDE[id];

    const dur = el.getAttribute('data-dur');
    if (dur && GT.DUR_NAMES[dur]) {
      return {
        title: `${GT.DUR_NAMES[dur]} に設定`,
        kbd: '＋ / － キーで変更可',
        desc: `これから入力する音符や、現在選択している音符の長さを「${GT.DUR_NAMES[dur]}」にします。`,
        how: '先にこのボタンを押してからTAB譜上で数字キーを打つか、入力済みの音符にカーソルを合わせて押すと長さが変わります。',
      };
    }

    const chordName = el.getAttribute('data-chord');
    if (chordName) {
      return {
        title: `和音「${chordName}」をワンクリック入力`,
        kbd: '',
        desc: `${chordName} コードのギター押さえ方（6弦分のフレット番号）とコードネームを現在の拍に一発で配置します。`,
        how: '入力したい拍にカーソルを合わせてクリックするだけです（「連続入力」がONなら自動で次の拍へ進みます）。',
      };
    }

    const tupN = el.getAttribute('data-tup-n');
    if (tupN) {
      const tupBeats = el.getAttribute('data-tup-beats') || '1';
      return {
        title: `${tupBeats === '1' ? '1拍' : tupBeats + '拍'}に ${tupN} 個の音符を詰め込む（${tupN}連符）`,
        kbd: '',
        desc: `カーソル位置の ${tupBeats} 拍分の長さを ${tupN} 等分した連符グループを作成します。`,
        how: 'クリックすると即座に連符が作られます。作成後は数字キーや指板クリックで各連符の音を入力できます。',
      };
    }

    if (el.classList.contains('rail-button')) {
      const lbl = (el.querySelector('.rail-label')?.textContent || '').trim();
      const map = {
        選択: '範囲選択・コピー・切り取り・貼り付け・音削除・集中練習登録のツールパネルを横に開きます。',
        小節: '小節の挿入・複製・削除・拍子変更・リピート記号などの小節編集パネルを横に開きます。',
        奏法: 'ハンマリング(H/P)、スライド、チョーキング、ビブラート、ブリッジミュート等のギター奏法パネルを開きます。',
        和音: 'C・G・Amなどのワンクリック和音入力バーとパワーコード一発生成パネルを開きます。',
      };
      if (map[lbl]) {
        return {
          title: `「${lbl}」ツールパネルを開閉`,
          kbd: 'Escで閉じる',
          desc: map[lbl],
          how: 'クリックするとサブパネルが開き、もう一度クリックすると閉じます。',
        };
      }
    }

    const rawTitle = el.getAttribute('data-orig-title') || el.getAttribute('title');
    if (rawTitle) {
      return {
        title: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 28) || 'ボタンガイド',
        kbd: '',
        desc: rawTitle,
        how: 'クリックして実行します。',
      };
    }
    return null;
  }

  function initButtonUsageTooltips() {
    const tipEl = $('btn-usage-tooltip');
    if (!tipEl) return;
    let hoverTimer = null;
    let activeTarget = null;

    const hideTip = () => {
      clearTimeout(hoverTimer);
      hoverTimer = null;
      activeTarget = null;
      tipEl.classList.add('hidden');
      tipEl.setAttribute('aria-hidden', 'true');
    };

    const showTipFor = target => {
      const info = getUsageGuideForElement(target);
      if (!info) {
        hideTip();
        return;
      }
      if (target.hasAttribute('title')) {
        target.setAttribute('data-orig-title', target.getAttribute('title'));
        target.removeAttribute('title');
      }
      const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      tipEl.innerHTML = `
        <div class="tip-head">
          <span class="tip-title">${esc(info.title)}</span>
          ${info.kbd ? `<span class="tip-kbd">${esc(info.kbd)}</span>` : ''}
        </div>
        <div class="tip-desc">${esc(info.desc)}</div>
        ${info.how ? `<div class="tip-how">💡 <b>使い方:</b> ${esc(info.how)}</div>` : ''}
      `;
      tipEl.classList.remove('hidden');
      tipEl.setAttribute('aria-hidden', 'false');

      const rect = target.getBoundingClientRect();
      const tw = tipEl.offsetWidth || 280;
      const th = tipEl.offsetHeight || 90;
      let left = rect.left + rect.width / 2 - tw / 2;
      left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
      let top = rect.bottom + 8;
      if (top + th > window.innerHeight - 8) {
        top = Math.max(8, rect.top - th - 8);
      }
      tipEl.style.left = `${Math.round(left)}px`;
      tipEl.style.top = `${Math.round(top)}px`;
    };

    document.addEventListener('pointerover', e => {
      const btn = e.target && e.target.closest ? e.target.closest('button.btn, select[title], select[data-orig-title], .speed-box, .pitch-box, .bpm-box') : null;
      if (!btn || btn.classList.contains('fb-cell')) {
        if (activeTarget) hideTip();
        return;
      }
      if (btn === activeTarget) return;
      clearTimeout(hoverTimer);
      activeTarget = btn;
      if (btn.hasAttribute('title')) {
        btn.setAttribute('data-orig-title', btn.getAttribute('title'));
        btn.removeAttribute('title');
      }
      hoverTimer = setTimeout(() => {
        if (activeTarget === btn) showTipFor(btn);
      }, 140);
    });

    document.addEventListener('pointerout', e => {
      if (!activeTarget) return;
      const rel = e.relatedTarget;
      if (rel && activeTarget.contains(rel)) return;
      hideTip();
    });

    document.addEventListener('pointerdown', hideTip);
    window.addEventListener('scroll', hideTip, true);
  }

  /* ---------- PCデスクトップアプリ化・インストーラー案内 ---------- */
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = $('btn-install-app');
    if (btn) btn.classList.add('ready-install');
  });

  function isStandaloneDesktopApp() {
    return (
      window.location.search.includes('desktop=1') ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  function openDesktopAppModal() {
    const isDesktop = isStandaloneDesktopApp();
    const hasPwaPrompt = !!deferredInstallPrompt;
    const html = `
      <div class="help-grid">
        <div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:12px;">
          <b style="color:#38bdf8;font-size:13px;">${
            isDesktop
              ? '✅ 現在、PCデスクトップアプリ版として動作中です（ブラウザ版とクラウド同期済）'
              : '🎸 TabCraft をパソコンの専用アプリとして使う（ブラウザ版とクラウド自動同期）'
          }</b>
          <p style="margin:6px 0 0;color:#cbd5e1;font-size:12px;">
            ブラウザのタブやアドレスバーのない<b>専用デスクトップウィンドウ</b>で起動し、ブラウザ版で保存した楽譜もPCアプリ版へ自動で同期されます。
          </p>
        </div>

        <button type="button" class="btn primary" id="dl-win-installer" style="height:auto;padding:11px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>💿 方法1: Windows用インストーラー (TabCraft-Setup.exe) をダウンロード・実行【おすすめ】</b><br>
            <span style="font-size:11px;opacity:0.92;">パソコン（<code>%LOCALAPPDATA%\\Programs\\TabCraft</code>）に本体アプリ <code>TabCraft.exe</code> をインストールし、デスクトップとスタートメニューに専用アイコンを作成します。</span>
          </div>
        </button>

        <button type="button" class="btn" id="trigger-pwa-install" style="height:auto;padding:11px 14px;justify-content:flex-start;text-align:left;">
          <div>
            <b>📲 方法2: ブラウザの「アプリとしてインストール (PWA)」を実行 ${hasPwaPrompt ? '【ワンクリック対応】' : ''}</b><br>
            <span style="font-size:11px;color:#94a3b8;">${
              hasPwaPrompt
                ? 'クリックするとすぐに「TabCraft をインストールしますか？」ダイアログが表示されます。'
                : 'アドレスバー右端の「インストール（PCアイコン）」またはブラウザメニューの「アプリ → このサイトをアプリとしてインストール」からも即座にアプリ化できます。'
            }</span>
          </div>
        </button>
      </div>
    `;
    openModal('💻 パソコンにアプリとしてインストール (Windows / PWA)', html, () => true);
    setTimeout(() => {
      const dlBtn = $('dl-win-installer');
      if (dlBtn) {
        dlBtn.addEventListener('click', () => {
          const a = document.createElement('a');
          a.href = 'TabCraft-Setup.exe';
          a.download = 'TabCraft-Setup.exe';
          document.body.appendChild(a);
          a.click();
          a.remove();
          $('modal-backdrop').classList.add('hidden');
          toast('💿 TabCraft-Setup.exe をダウンロードしました（開くとPCにインストールされます）');
        });
      }
      const pwaBtn = $('trigger-pwa-install');
      if (pwaBtn) {
        pwaBtn.addEventListener('click', async () => {
          if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            const choice = await deferredInstallPrompt.userChoice;
            if (choice && choice.outcome === 'accepted') {
              deferredInstallPrompt = null;
              $('modal-backdrop').classList.add('hidden');
              toast('🎉 TabCraft をパソコンにインストールしました！');
            }
          } else {
            toast('上部の「方法1: TabCraft-Setup.exe」を使うか、ブラウザ右上の「アプリとしてインストール」を選択してください');
          }
        });
      }
    }, 0);
  }

  async function init() {
    document.body.classList.toggle('is-desktop-app', isStandaloneDesktopApp());

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) state.score = GT.prepare(JSON.parse(saved));
    } catch (e) {}
    if (!state.score) state.score = GT.SAMPLES.showcase();
    bindUI();
    fullRender();

    // Service Worker 登録（http/https/127.0.0.1 動作時）
    if ('serviceWorker' in navigator && (location.protocol === 'http:' || location.protocol === 'https:')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    if (GT.Cloud) {
      // まず共有クラウドサーバー（ブラウザ版⇔アプリ版共通ストレージ）と双方向同期
      await syncCloudNow(false);
      const existing = await GT.Cloud.listScores();
      if (!existing.length) {
        const s2 = GT.SAMPLES.acoustic();
        await GT.Cloud.saveScore(s2, 'both', true);
        await GT.Cloud.saveScore(state.score, state.view.mode, false);
      } else if (!state.score.cloudId) {
        await GT.Cloud.saveScore(state.score, state.view.mode, false);
      }
      await refreshLibraryCount();

      // ウィンドウ切替時やバックグラウンドでの自動クラウド同期
      window.addEventListener('focus', () => syncCloudNow(false));
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) syncCloudNow(false);
      });
      setInterval(() => {
        if (!document.hidden && !A.isPlaying()) syncCloudNow(false);
      }, 4000);
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();
