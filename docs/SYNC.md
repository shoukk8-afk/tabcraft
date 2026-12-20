# 楽譜の保存と端末の同期（v3）

## しくみ

| | 内容 |
|---|---|
| 保存場所 | 各端末のブラウザ内データベース（IndexedDB `TabCraftLibrary_v3`）。デスクトップ版はアプリ専用ウィンドウのプロファイル内（`%LOCALAPPDATA%\TabCraft\AppProfile`）。ネットがなくても使えます。 |
| 同期 | TabCraft 自身のサーバー（Vercel の `/api/v2/*`）だけを使います。外部サービス（旧 ntfy.sh / bytebin / QR 画像サービス）は使いません。 |
| 端末の登録 | アカウントもパスワードもありません。最初の端末で「☁ 同期を始める」と同期ライブラリができ、ほかの端末は **8 文字の接続コード**（10 分間・1 回限り）か **QR コード** で参加します。 |
| 端末の管理 | 「☁ 同期」画面に同期中の端末が一覧表示され、名前変更・**外す**（リモートでの登録解除）ができます。外された端末は二度と同期できず、その端末の楽譜はその端末に残ります。 |
| 競合 | 楽譜・フォルダごとに更新時刻を持ち、**新しいほうが勝ちます**（サーバー側で原子的に判定）。削除も同じ規則で伝わります。 |
| 共有 | 短い共有リンク（`#share=…`、1 年有効、同期中の端末で作成）と、楽譜データを URL に入れるデータ入りリンク（`#online=…`、サーバー不要）。QR コードは端末内で生成します。 |

### サーバーに保存されるもの

- 同期ライブラリ ID、端末ごとの名前・種類・最終アクセス時刻
- 端末の鍵は **SHA-256 ハッシュのみ** を保存（鍵そのものは端末にだけあります）
- 楽譜・フォルダのデータ（サムネイルは送らず各端末で作ります）
- 最後の端末が同期をやめると、ライブラリのデータはすべて削除されます

## Vercel での設定（必須・1 回だけ）

同期サーバーのデータは **Upstash Redis** に保存します。設定するまで、同期画面には「同期サーバーの保存先がまだ設定されていません」と表示されます（端末内保存はそのまま使えます）。

1. Vercel のプロジェクト → **Storage**（または Marketplace）→ **Upstash for Redis** を追加し、このプロジェクトに接続する
2. 環境変数 `KV_REST_API_URL` と `KV_REST_API_TOKEN`（または `UPSTASH_REDIS_REST_URL` と `UPSTASH_REDIS_REST_TOKEN`）が自動で入ったことを確認する
3. 再デプロイする
4. `https://<ドメイン>/api/health` が `{"ok":true,"api":2,"storage":"redis","persistent":true}` になれば完了

## API（`/api/v2`）

すべて JSON。端末の鍵は `Authorization: Bearer <token>`。

| エンドポイント | 内容 |
|---|---|
| `POST /api/v2/library` | 同期ライブラリを作成し、この端末を登録（鍵を返す） |
| `GET /api/v2/library` | 端末一覧 |
| `PATCH /api/v2/library` | 端末名の変更 `{deviceId?, name}` |
| `DELETE /api/v2/library?deviceId=` | 端末を外す（省略時は自分＝同期をやめる） |
| `POST /api/v2/pair` | `{action:"create"}` 接続コード発行 / `{action:"join", code, deviceName, platform}` 参加 |
| `POST /api/v2/sync` | `{cursor, push:[doc]}` → `{results, changes, cursor, more}`（差分同期） |
| `POST/GET/DELETE /api/v2/share` | 共有リンクの作成・取得（公開）・削除 |
| `GET /api/health` | 状態確認 |

制限: 端末 20 台／ライブラリ、1 件 900KB まで、接続コード発行 30 回／10 分、参加 20 回／10 分／IP、ライブラリ作成 10 回／時／IP。

## 以前のデータの引き継ぎ

初回起動時に自動で新しいデータベースへ移します（端末 ID と端末名もそのまま）。

- ブラウザ版: `localStorage`（`tabcraft_device_scores_v2` ほか）と IndexedDB `TabCraftDeviceDB_v2`
- デスクトップ版: 上記に加えて `%LOCALAPPDATA%\TabCraft\CloudStore\cloud-store.json`（ランチャーの `GET /api/legacy-store` 経由で読み取りのみ）

旧方式の「合言葉（ルーム ID）」による同期は終了しました。古い `#online=` / `#s=` リンクやコードは引き続き開けます。

## 開発

```bash
npm run serve        # http://localhost:5173 （静的ファイル + /api。データは .data/tabcraft-v2.json）
npm test             # API テスト（Redis の環境変数があれば Redis で実行）
```

- `ui/tc-cloud.js` … 端末内データベース・同期エンジン・旧データの移行。バンドルの `Cloud` オブジェクトを差し替えます（`scripts/build-prod.mjs` の `applyCloudHook`）。
- `ui/tc-sync-ui.js` … 「☁ 同期」画面と共有画面
- `ui/tc-library.js` … 楽譜ライブラリ（保存した楽譜の一覧）の画面。古い一覧画面は非表示のまま残し、各操作はその画面のボタンを押して実行する（開く・保存・書き出し・フォルダ操作の動きは元のまま）
- `ui/tc-panels.js` … 左のツールパネルのボタンのグループ分け、「ファイル・出力」「表示・設定」のドロップダウン、ダイアログ（✕ボタン・集中練習リストの削除確認）。ボタンは id のまま移動・名前変更するだけで、押したときの動きはアプリ本体のまま
- `ui/tc-keys.js` … 編集のショートカット（I / Shift+I で小節追加、D で小節複製、A で自動送り）、自動送りの設定の保存と楽譜の最後での小節自動追加、長い楽譜で画面外のページの描画を省略
- `ui/tc-fx.js` … マルチエフェクター（「🎛 音色」ボタン）。アプリ本体より先に読み込み、`AudioContext` の出力先をエフェクトチェーン（コンプ → ドライブ〔Clean / Classic Dist / Blues Drive / Metal / Fuzz、Drive・Tone・Level〕→ アンプEQ → キャビネット → グラフィックEQ〔9バンド〕→ コーラス → ディレイ → リバーブ → 音量）に差し替えるので、再生・ループ・集中練習の音すべてにかかる。ドライブは2段のクリッピング、キャビネットは 4×12 の特性を近似。音源は「エレキ（クリーン／ミュート）」（既定・General MIDI のエレキギターのサンプル。`ui/vendor/soundfont-player.min.js` で MusyngKite soundfont を CDN〔gleitz.github.io、失敗時は raw.githubusercontent.com〕から読み込み、Cache Storage に保存）、「弦モデル」（AudioWorklet の Karplus–Strong。サンプル読み込み中・失敗時もこれ）、「シンセ」（従来の音）。アプリの発振器を差し替えるだけなので、音程・ベンド・スライド・ビブラート・音量の指定はアプリのまま。設定とユーザープリセットは localStorage に保存
- `ui/vendor/qrcode.min.js` … QR コード生成（qrcode-generator, MIT）
- `ui/vendor/soundfont-player.min.js` … ギターのサンプル音源の読み込み（soundfont-player 0.12.0, MIT）。`ui/tc-fx.js` が必要なときに読み込む
- `api/_lib/store.js` … 保存先（Upstash Redis / ローカルファイル）
- `desktop/TabCraftLauncher.cs` … デスクトップ版ランチャー（ポート 49188 固定で配信し、アプリウィンドウを開くだけ。ウィンドウを閉じると自動終了）
