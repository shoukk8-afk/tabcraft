/* TabCraft — samples.js
 * ギターコード辞書と、スライド・ハンマリング・プリング・チョーキング・ハーモニクス等を網羅したサンプルスコア
 */
(function () {
  'use strict';
  const GT = window.GT;

  /* よく使うギターコード押さえ方 (1弦〜6弦のフレット, -1はミュート) */
  GT.CHORDS = [
    { name: 'C', frets: [0, 1, 0, 2, 3, -1] },
    { name: 'Cmaj7', frets: [0, 0, 0, 2, 3, -1] },
    { name: 'Cadd9', frets: [0, 3, 0, 2, 3, -1] },
    { name: 'D', frets: [2, 3, 2, 0, -1, -1] },
    { name: 'Dm', frets: [1, 3, 2, 0, -1, -1] },
    { name: 'D7', frets: [2, 1, 2, 0, -1, -1] },
    { name: 'Dsus4', frets: [3, 3, 2, 0, -1, -1] },
    { name: 'E', frets: [0, 0, 1, 2, 2, 0] },
    { name: 'Em', frets: [0, 0, 0, 2, 2, 0] },
    { name: 'E7', frets: [0, 0, 1, 0, 2, 0] },
    { name: 'Em7', frets: [0, 3, 0, 2, 2, 0] },
    { name: 'F', frets: [1, 1, 2, 3, 3, 1] },
    { name: 'Fmaj7', frets: [0, 1, 2, 3, -1, -1] },
    { name: 'G', frets: [3, 0, 0, 0, 2, 3] },
    { name: 'G7', frets: [1, 0, 0, 0, 2, 3] },
    { name: 'A', frets: [0, 2, 2, 2, 0, -1] },
    { name: 'Am', frets: [0, 1, 2, 2, 0, -1] },
    { name: 'A7', frets: [0, 2, 0, 2, 0, -1] },
    { name: 'Am7', frets: [0, 1, 0, 2, 0, -1] },
    { name: 'Asus4', frets: [0, 3, 2, 2, 0, -1] },
    { name: 'B7', frets: [2, 0, 2, 1, 2, -1] },
    { name: 'Bm', frets: [2, 3, 4, 4, 2, -1] },
    { name: 'E5', frets: [-1, -1, -1, 2, 2, 0] },
    { name: 'A5', frets: [-1, -1, 2, 2, 0, -1] },
    { name: 'D5', frets: [-1, 3, 2, 0, -1, -1] },
    { name: 'G5', frets: [-1, -1, 0, 0, 5, 3] },
  ];

  const b = (value, notes, extra) =>
    Object.assign(
      {
        id: GT.uid(),
        value,
        dots: 0,
        tuplet: null,
        rest: !notes || !notes.length,
        notes: (notes || []).map(n => Object.assign({}, n)),
      },
      extra || {}
    );

  GT.SAMPLES = {
    showcase: function () {
      const s = {
        version: 1,
        title: 'TabCraft デモ — ギター奏法ショーケース',
        composer: 'TabCraft Studio',
        tempo: 108,
        tuning: GT.TUNINGS[0].notes.slice(),
        tuningId: 'standard',
        capo: 0,
        key: 1, // G major / E minor
        measures: [],
      };

      // 小節1: ハンマリング・プリング・スライドを交えたブルースロック風リフ
      const m1 = GT.newMeasure({ n: 4, d: 4 });
      m1.section = 'Intro Riff';
      m1.repStart = true;
      m1.beats = [
        b(8, [{ s: 6, f: 0 }], { chord: 'Em7', pm: true, stroke: 'down' }),
        b(8, [{ s: 6, f: 0 }], { pm: true, stroke: 'up' }),
        b(8, [{ s: 5, f: 5, hp: true }]),
        b(8, [{ s: 5, f: 7 }]),
        b(8, [{ s: 4, f: 5, slide: 'legato' }]),
        b(8, [{ s: 4, f: 7, vib: 'normal' }]),
        b(8, [{ s: 3, f: 7, hp: true }]),
        b(8, [{ s: 3, f: 5 }]),
      ];

      // 小節2: チョーキング＆リリース、ビブラート、グリス
      const m2 = GT.newMeasure({ n: 4, d: 4 });
      m2.repEnd = 2;
      m2.beats = [
        b(4, [{ s: 3, f: 7, bend: { type: 'bendRelease', amt: 1 } }], { chord: 'G' }),
        b(8, [{ s: 3, f: 5, hp: true }]),
        b(8, [{ s: 4, f: 7 }]),
        b(4, [{ s: 3, f: 9, slideIn: 'below', vib: 'wide' }], { chord: 'A7' }),
        b(4, [{ s: 2, f: 8, bend: { type: 'bend', amt: 1 }, slideOut: 'down' }]),
      ];

      // 小節3: アルペジオ＋Let Ring＋ナチュラルハーモニクス
      const m3 = GT.newMeasure({ n: 4, d: 4 });
      m3.section = 'Clean Arp';
      m3.beats = [
        b(4, [{ s: 6, f: 0 }, { s: 4, f: 2 }, { s: 3, f: 0 }, { s: 2, f: 0 }, { s: 1, f: 0 }], { chord: 'Em', arp: 'up', lr: true }),
        b(8, [{ s: 3, f: 12, harm: 'N' }], { lr: true }),
        b(8, [{ s: 2, f: 12, harm: 'N' }], { lr: true }),
        b(4, [{ s: 1, f: 12, harm: 'N', vib: 'normal' }], { lr: true }),
        b(4, [{ s: 1, f: 7, harm: 'N' }], { chord: 'D', lr: true }),
      ];

      // 小節4: タッピング＆ブラッシング＆エンディング和音
      const m4 = GT.newMeasure({ n: 4, d: 4 });
      m4.section = 'Lead & End';
      m4.beats = [
        b(16, [{ s: 1, f: 12, tap: true, hp: true }], { chord: 'Cadd9' }),
        b(16, [{ s: 1, f: 5, hp: true }]),
        b(16, [{ s: 1, f: 8, hp: true }]),
        b(16, [{ s: 1, f: 5 }]),
        b(8, [{ s: 6, f: 0, dead: true }, { s: 5, f: 0, dead: true }, { s: 4, f: 0, dead: true }]),
        b(8, [{ s: 2, f: 10, ghost: true }]),
        b(2, [{ s: 6, f: 0 }, { s: 5, f: 2 }, { s: 4, f: 2 }, { s: 3, f: 0 }, { s: 2, f: 3 }, { s: 1, f: 0 }], { chord: 'Em7', arp: 'up', lr: true }),
      ];

      s.measures = [m1, m2, m3, m4].map(GT.normalize);
      return s;
    },

    acoustic: function () {
      const s = {
        version: 1,
        title: '陽だまりのアルペジオ (Fingerstyle)',
        composer: 'TabCraft Studio',
        tempo: 88,
        tuning: GT.TUNINGS[0].notes.slice(),
        tuningId: 'standard',
        capo: 2,
        key: 0,
        measures: [],
      };
      const m1 = GT.newMeasure({ n: 4, d: 4 });
      m1.section = 'Aメロ';
      m1.beats = [
        b(8, [{ s: 5, f: 3 }, { s: 2, f: 1 }], { chord: 'C', lr: true }),
        b(8, [{ s: 4, f: 2 }], { lr: true }),
        b(8, [{ s: 3, f: 0 }], { lr: true }),
        b(8, [{ s: 1, f: 0, hp: true }], { lr: true }),
        b(8, [{ s: 1, f: 3 }], { lr: true }),
        b(8, [{ s: 3, f: 0 }], { lr: true }),
        b(4, [{ s: 2, f: 1, vib: 'normal' }], { lr: true }),
      ];
      const m2 = GT.newMeasure({ n: 4, d: 4 });
      m2.beats = [
        b(8, [{ s: 6, f: 3 }, { s: 2, f: 3 }], { chord: 'G', lr: true }),
        b(8, [{ s: 4, f: 0 }], { lr: true }),
        b(8, [{ s: 3, f: 0 }], { lr: true }),
        b(8, [{ s: 2, f: 0, slide: 'shift' }], { lr: true }),
        b(4, [{ s: 2, f: 3 }], { lr: true }),
        b(4, [{ s: 1, f: 3 }], { lr: true }),
      ];
      const m3 = GT.newMeasure({ n: 4, d: 4 });
      m3.beats = [
        b(8, [{ s: 5, f: 0 }, { s: 2, f: 1 }], { chord: 'Am7', lr: true }),
        b(8, [{ s: 4, f: 2 }], { lr: true }),
        b(8, [{ s: 3, f: 0 }], { lr: true }),
        b(8, [{ s: 2, f: 1, hp: true }], { lr: true }),
        b(4, [{ s: 2, f: 0 }], { chord: 'Fmaj7', lr: true }),
        b(4, [{ s: 4, f: 3 }, { s: 3, f: 2 }, { s: 2, f: 1 }], { arp: 'up', lr: true }),
      ];
      const m4 = GT.newMeasure({ n: 4, d: 4 });
      m4.beats = [
        b(2, [{ s: 5, f: 3 }, { s: 4, f: 2 }, { s: 3, f: 0 }, { s: 2, f: 1 }, { s: 1, f: 0 }], { chord: 'C', arp: 'up', lr: true }),
        b(2, []),
      ];
      s.measures = [m1, m2, m3, m4].map(GT.normalize);
      return s;
    },
  };
})();
