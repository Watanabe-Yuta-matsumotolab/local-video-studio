# Local Video Studio

ローカルAIを使う動画編集ソフトと、ゆっくり実況・解説動画の台本づくりを助ける Claude Code 用 Skill のセットです。素材の解析・編集・音声合成はこのPCの中で行います。

- **local-video-studio/**：動画編集ソフト本体（Electron + ffmpeg）。タイムライン編集、ワイプ、字幕、無音検出、ローカルLLM（Ollama）による構成・演出、VOICEVOX による読み上げ、立ち絵の口パク・表情・動き、効果音、MP4書き出し。使い方は [local-video-studio/README.md](local-video-studio/README.md)。
- **.claude/skills/yukkuri-\*/**：Claude Code 用 Skill。企画→台本→採点と修正→アプリへの受け渡しを進める。長いプレイ録画から見どころを探して切り出し表（cuts.json）を作る Skill もあります。入口は `yukkuri-studio`。
- **characters/profiles.json**：キャラクターの口調・一人称・役割の設定。アプリと Skill が同じものを読みます。

## 必要なもの

| もの | 用途 | 必須 |
|---|---|---|
| Node.js | アプリの実行 | ○ |
| ffmpeg / ffprobe（PATH に通す） | 読み込み・解析・書き出し | ○ |
| [Ollama](https://ollama.com/) と gemma 系モデル | 構成・演出・映像からのセリフ作成 | 任意 |
| [VOICEVOX](https://voicevox.hiroshiba.jp/) | セリフの読み上げ（なければ Windows 標準の音声） | 任意 |
| Python 3（Windows では `py -3`） | Skill の補助スクリプト | Skill を使うとき |
| [Claude Code](https://claude.com/claude-code) | Skill を使う | Skill を使うとき |
| Antigravity CLI（`agy`） | 録画の見どころ探しと台本のセカンドオピニオン（Gemini） | 任意 |

## はじめかた

```bash
cd local-video-studio
npm install
npm start
```

Windows ではフォルダーのパスを短くしてください（260文字制限で Electron が起動しないことがあります）。

Skill を使うときは、このリポジトリの一番上のフォルダーで Claude Code を開き、「ゆっくり解説を作りたい」などと頼みます。台本は `projects/<日付>-<名前>/script.txt` に作られ、アプリの「台本」→「⋯」→「台本ファイルを開く…」で読み込めます。

## フォルダー構成

```
.claude/skills/yukkuri-*/   Claude Code 用 Skill
characters/profiles.json    キャラクター設定（立ち絵素材はここに各自で置く）
local-video-studio/         動画編集ソフト
sounds/                     効果音（各自で置く）
projects/                   作業フォルダー（リポジトリには含めない）
training/                   書き出し時にたまる学習データ（リポジトリには含めない）
```

## 含めていないもの・注意

- **立ち絵・効果音・テスト用の動画素材は含めていません。** 立ち絵は、ゆっくりMovieMaker4 の「動く立ち絵」形式の素材フォルダーを `characters/` に置くと使えます。素材ごとの利用規約に従ってください。
- **VOICEVOX** を使った動画には、使ったキャラクターのクレジット（例：`VOICEVOX:ずんだもん`）が必要です。各キャラクターの利用規約も確認してください。
- **霊夢・魔理沙**は東方Projectのキャラクターです。二次創作として扱う場合は東方Projectの二次創作ガイドラインに従ってください。`characters/profiles.json` の設定文は本リポジトリの作者が書いたものです。
- **Antigravity CLI** を使う機能（`scan_footage.py --engine agy`、`second_opinion.py`）は、縮小した一覧画像や台本を Google のサーバーへ送り、利用者のアカウントの利用枠を使います。外へ送りたくないときは `--engine ollama`（ローカルの gemma）を使ってください。
- 録画から作った動画を公開するときは、各ゲームの映像利用ガイドラインを確認してください。

## ライセンス

[LICENSE](LICENSE) を参照してください。依存パッケージ（Electron、Transformers.js、Playwright、IBM Plex フォントなど）はそれぞれのライセンスに従います。
