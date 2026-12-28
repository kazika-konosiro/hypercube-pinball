# Hypercube Pinball (ハイパーキューブ・ピンボール)

**Live Demo (Cloudflare Workers + D1):** https://hypercube-pinball.kazika-konosiro.workers.dev

2D / 3D / 4D / 5D 超立方体（正方形・立方体・テッセラクト・ペンテラクト）の透視投影ワイヤーフレームをバンパー＆ブロックとして用いる、**ジェネレーティブ音楽 × ピンボールゲーム**です。

## 主な機能 (Implemented)

- **2D / 3D / 4D（初期値）/ 5D 次元モード**
  - スタートメニューおよび右サイドバーからリアルタイム切替可能。
  - **2D Square**: 4頂点・4辺（平面回転 `CW` / `CCW`）
  - **3D Cube**: 8頂点・12辺（`3D→2D` 透視投影、`XZ+YZ` / `XY+YZ`）
  - **4D Tesseract（初期値）**: 16頂点・32辺（`4D→3D→2D` 透視投影、`XW+YZ` / `XY+ZW`）
  - **5D Penteract**: 32頂点・80辺（`5D→4D→3D→2D` 3段階透視投影、V軸カラー＆FM倍音）
- **ブロック崩し式・部分穴あき＆内部連続反射**
  - ボールが辺に当たると、衝突箇所にボールサイズの部分的な穴が開き、そこから内部へ進入すると残りのライン上で連続反射（`×1.5` ボーナス）。
  - 4フリッパー構成（下段2＋中段2）、フリッパー長さ調整（`0.70×`〜`1.25×`、初期値 `1.10× EASY`）、下段オープン・ドレイン。
- **Web Audio API ジェネレーティブ・シンセサイザー**
  - 衝突座標 Y → 音高（Pentatonic / Dorian / Lydian / Hirajoshi スケール量子化）、X → ステレオ定位、W/Z深度 → 音量＆LPF明るさ、同期姿勢（Sync Time）で和音カデンツ。
- **プロ・ピンボール技術ベースの自動プレイ AI (`P`)**
  - Cradle & Aim / Drop Catch / Live Catch / Dead Bounce / Ski Pass / Slap Save / Stage Flipping を実装。
- **機械学習モード (`L`) ＋ Cookie 永続化**
  - **Double DQN ＋ 2層隠れ層 MLP（`12 → 24 → 16 → 8`）**、Experience Replay Buffer（2,048遷移）、Target Network、Huber 損失、DQfD マージン模倣学習、`1× / 4× / 16×` 高速学習、Cookie 自動保存＆途中再開。
- **アーケード風クラウド共有ハイスコアランキング（Cloudflare Workers + D1 無料枠対応）**
  - ゲーム終了時に **半角アルファベット（A–Z）最大3文字** のアーケードネームを入力してクラウド（Cloudflare D1）へ記録。
  - アクセス元 IP から国を自動判定し、ランキングの名前後ろに国旗＋国コード（例: `🇯🇵 JP`）を表示。
  - 右サイドバーの Top 5 リアルタイム表示および Top 20 モーダル（`[T]`）で全次元 / 次元別ランキングを閲覧可能。
- **不適切ワード（卑猥・暴力的表現）の厳格フィルタリング＆得点無効化**
  - クライアント側＋サーバー側（[src/profanity.js](src/profanity.js) / [src/worker.js](src/worker.js)）の両方で日本語・英語の卑猥・暴力ワード（全角・半角・カタカナ/ひらがな・文字間記号・伏字・リート表記を含む）を厳格チェック。
  - 該当ワードが入力された場合は **名前を即座に削除し、得点なし（0点・ランキング登録不可・ベストスコア無効化）** として処理します。
- **日英バイリンガル UI (`EN` / `日本語`)・ヘルプモーダル (`H`)・ホバーツールチップ**

## ローカルでの起動・テスト方法

Cloudflare Workers + D1（ローカル SQLite）でクラウドランキング込みのフル機能を起動できます：

```bash
npm install
npm run test:filter
npm run db:migrate:local
npm run dev
# ブラウザで http://localhost:8787/ を開く
```

## Cloudflare 無料枠へのデプロイ方法

Cloudflare **Workers（無料枠）+ Workers Static Assets + Cloudflare D1（無料枠）** でクレジットカード不要・完全無料で公開できます。

```bash
# 1. D1 データベース作成（無料枠）
npx wrangler d1 create hypercube-pinball-db
# -> 出力された database_id を wrangler.jsonc に設定

# 2. 本番 D1 へマイグレーション適用
npm run db:migrate:remote

# 3. Cloudflare Workers へデプロイ
npm run deploy
```
