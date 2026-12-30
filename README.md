# Hypercube Pinball v1.1 (ハイパーキューブ・ピンボール)

**Live Demo (Cloudflare Workers + D1):** https://hypercube-pinball.kazika-konosiro.workers.dev

2D / 3D / 4D / 5D 超立方体（正方形・立方体・テッセラクト・ペンテラクト）の透視投影ワイヤーフレームをバンパー＆ブロックとして用いる、**ジェネレーティブ音楽 × ピンボールゲーム**です。

## v1.1 の主な改善点

1. **目的の一文明示 ＆ おすすめスタート画面**
   - タイトル画面・HUD に「**キューブを削って 0% にすると WAVE クリア！**」を明示。
   - スタート画面は「おすすめ：4D Arcade」を主役にし、2D〜5D・自動プレイ・機械学習モードは折りたたみに集約。
2. **爽快な削れ速度とスコア内訳ポップアップ**
   - 穴あき幅＆隣接エッジへの破断波及を強化し、1球で 10〜20% しっかり削れて WAVE クリアを目指せるテンポに調整。
   - ヒット時の破片パーティクル＆フラッシュを強化し、`SKILL SHOT +400` / `EDGE BREAK` / `CORE ×1.5` / `⚡ RESONANCE!` / `BUMPER` / `SLINGSHOT` などスコア内訳をその場で表示。
3. **狙える SYNC（共鳴）予告演出**
   - SYNC の変動を滑らかにし、65%〜83% でシアン収束リング＋予告音、84%以上でオレンジゴールド発光＋`⚡ SYNC READY!` を表示して狙い撃ち可能に。
4. **ドレイン救済 ＆ 下部プレイフィールド充実**
   - 発射後 **8秒間のボールセーバー（`🛡 BALL SAVE`）**、下段フリッパーの中央ギャップ縮小、下部ポップバンパー3基＆左右スリングショット2基を追加。
5. **UI 整理 ＆ ランキングのシンプル化**
   - 狭い画面でもはみ出さない1行ヘッダー（設定・モード・AI・言語を `⚙ メニュー` に集約）と、SCORE・CUBE% を大きく見せる2段 HUD。
   - **半角アルファベット（A–Z）最大3文字**＋**IP 自動判定の国旗・国コード表示（例: `🇯🇵 JP`）** の Cloudflare D1 クラウド共有ランキング（不適切ワードフィルタ／0点無効化機能は削除済み）。

## 主な機能 (Implemented)

- **2D / 3D / 4D（おすすめ）/ 5D 次元モード**
- **ブロック崩し式・部分穴あき＆内部連続反射（×1.5）**
- **Web Audio API 10音色ジェネレーティブ・シンセサイザー**（ピアノ / ギター / ティンホイッスル / 箏 / シューゲイザー / FMシンセ / マリンバ / グラスハープ / チップチューン / アナログリード、試聴＆自動保存対応）
- **タッチ対応端末での操作ボタン自動非表示**（スマホ・タブレット等のタッチ入力端末では画面下部のフリッパー／発射ボタンを自動で非表示にし、キャンバス直接タップで発射・左右フリッパー操作可能。`⚙ メニュー` から手動 ON/OFF 切替も可）
- **プロ・ピンボール技術ベースの自動プレイ AI (`P`)**
- **Double DQN ＋ 2層隠れ層 MLP（`12 → 24 → 16 → 8`）機械学習モード (`L`) ＋ Cookie 永続化**
- **Cloudflare Workers + D1 クラウド共有ハイスコアランキング**（英字 A–Z 最大3文字＋IP 国表示）

## ローカルでの起動・テスト方法

```bash
npm install
npm test
npm run db:migrate:local
npm run dev
# ブラウザで http://localhost:8787/ を開く
```

## PyTorch (CUDA) によるローカル GPU 学習 & プリセットモデル

ブラウザ上の `🧠 DQN + MLP Lab` と完全同一アーキテクチャ（`12 → 24 → 16 → 8` / `LeakyReLU(0.05)` / 848パラメータ）を、ローカルの NVIDIA GPU（例: **RTX 4060 Ti 8GB**）で高速に並列学習し、JSON 重みとしてブラウザに読み込めます。

### 1. CUDA 環境セットアップ & 学習実行

```bash
# PyTorch (CUDA 12.4) をインストール
pip install torch --index-url https://download.pytorch.org/whl/cu124
pip install -r scripts/requirements-cuda.txt

# 512並列環境で Double DQN + DQfD を GPU 学習し、ブラウザ用 JSON を出力
python scripts/train_dqn_cuda.py \
  --device cuda \
  --preset balanced \
  --steps 250000 \
  --out hypercube_cuda_dqn.json
```

- `--preset`: `balanced`（バランス型） / `aggressive`（攻撃・内部突入型） / `defensive`（落下防止型）
- `--import-weights <file.json>`: ブラウザから書き出した JSON 重みを引き継いで CUDA で追加学習できます。
- 出力された `.json` は、ブラウザの `🧠 ML` モード → `🧠 DQN + MLP Lab` の **`📥 CUDA/JSON読込`** ボタンから即座に適用できます。

### 2. 事前学習済みプリセットモデル（`public/models/`）

`🧠 DQN + MLP Lab` のプルダウンから、以下の事前学習済みモデルをワンクリックで切り替えられます。

- `hypercube_cuda_dqn2.json`: **CUDA Aggressive (250万回 / EP#2282)** — PyTorch CUDA で 250 万ステップ・2,282 エピソード学習した実戦モデル（Best 41,134）
- `pro_dqfd.json`: **Pro DQfD (バランス型)** — クレードル・狙い撃ちのバランス重視
- `konidaris_skill.json`: **Skill-Chaining (攻撃・内部突入型)** — Konidaris & Barto の *Pinball Domain* におけるスキル連鎖の知見に着想を得た積極的コア突入ポリシー
- `defensive_saver.json`: **Defensive Saver (堅実・落下防止型)** — 空振り抑制とドレイン防衛重視

> **Note（既存のオープンソースピンボール学習セットについて）**: 公開されているピンボール RL プロジェクト（[luizth/pinball-env](https://github.com/luizth/pinball-env) / [pfnet/pfrl](https://github.com/pfnet/pfrl) の Atari VideoPinball / [Azure/3DPinballAI](https://github.com/Azure/3DPinballAI) 等）は入力が 84×84 画像や 2D 質点座標であり、本ゲームの 12 次元特徴量・4 フリッパー（8 離散行動）MLP にそのまま重み転用できないため、本ゲーム専用の特徴量・行動空間に合わせて事前学習した 3 種のプリセットを同梱しています。

## ライセンス (License)

本プロジェクトのソースコードは **GNU Affero General Public License v3.0 (AGPL-3.0)** のもとで公開されています。詳細は [LICENSE](./LICENSE) をご覧ください。

- **ソースコード**: https://github.com/kazika-konosiro/hypercube-pinball
- **サードパーティ音源・ライブラリ**:
  - `FluidR3_GM` SoundFont (`gleitz/midi-js-soundfonts` via jsDelivr): **CC BY 3.0**
  - `Tailwind CSS`: **MIT License**
  - `Cloudflare Workers / D1 / Wrangler`: **Apache-2.0 / MIT License**


