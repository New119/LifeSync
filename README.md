# LifeSync

**LifeSync** は、カレンダーと家計管理を1つにまとめるWebアプリの個人開発プロジェクトです。最初は自分専用のローカルMVPを作り、将来は認証を導入して複数ユーザー向けに一般公開することを目指します。

> **現在の状態：LS-02 開発環境を整備（v0.1）**。health API と React の接続確認画面が動作します。予定・家計簿などの業務機能は後続Issueで実装します。

## めざす体験

- Googleカレンダーのように、予定を月・週・日単位で確認できる
- 収入・支出を日本円で記録し、月次の予算や内訳を見られる
- 予定と支出を紐付けて、外出などに使った金額を確認できる
- PCとスマートフォンで見やすい日本語UIを提供する

## 技術スタック

| 領域 | 技術 |
| --- | --- |
| 開発環境 | VS Code / Git / GitHub / ChatGPT Work / Codex |
| バックエンド | Python / FastAPI / SQLAlchemy / Alembic / SQLite |
| フロントエンド | React / TypeScript / Vite / Tailwind CSS |
| カレンダー・グラフ | FullCalendar / Recharts |
| 将来の公開時 | PostgreSQL / 認証 / HTTPS |

## MVP（v0.1）

予定CRUD、実績収支CRUD、予定と支出の紐付け、月間予算、カテゴリ別支出集計、ホーム・カレンダー・家計簿・予算画面を対象とします。カード支払予定や定期支払い、Google同期、一般公開は後続フェーズです。

**セキュリティ：** v0.1は未認証のため、開発サーバーとAPIを `127.0.0.1` に限定します。スマートフォンはまず表示サイズの検証のみ行い、実機からの利用は認証・HTTPS・アクセス制御が整った後に行います。個人の家計データ・DB・バックアップ・秘密情報はGitへ入れません。

## 開発資料

- [要件定義・技術仕様書 v0.1](docs/LifeSync_design_spec_v0.1.md) — 仕様の正本
- [開発エージェント規約](AGENTS.md) — Codexなどが守るルール
- [GitHub Issues](../../issues) — LS-01〜LS-18の作業計画

## 開発の始め方

Python **3.12.x**、Node.js **22.23.5**（`.nvmrc`）、npm **10.9.9**、uv **0.13.8** を使います。
Pythonのマイナー版は `backend/.python-version` / `requires-python` で固定します。
採用したパッケージ・ライセンス・互換性の確認先は [依存記録](docs/dependencies.md) を参照してください。

1. リポジトリをクローンし、仕様書と `AGENTS.md` を読む。
2. [Python](https://www.python.org/downloads/)、[Node.js](https://nodejs.org/en/download)、[uv](https://docs.astral.sh/uv/getting-started/installation/) を導入する。WindowsではPowerShellで実行でき、仮想環境のactivateは不要。WSLを使う場合はLinux版Nodeを導入し、Windows版npmを混在させない。
3. リポジトリのルートから依存を導入する。`uv sync --locked` と `npm ci` はコミット済みのロックを使い、依存更新時以外はロックを再生成しない。

```sh
cd backend
uv sync --locked
cd ../frontend
npm ci
```

環境変数の設定は不要です。`.env.example` は設定追加時のひな形です。
SQLiteのDB・マイグレーション・初期化はLS-03で追加し、起動時のDB作成は行いません。

### 起動

ターミナルを2つ開き、それぞれリポジトリのルートから実行します。

```sh
cd backend
uv run --locked python -m app
```

```sh
cd frontend
npm run dev
```

- React: <http://127.0.0.1:5173>（「API接続：正常」を確認）
- API: <http://127.0.0.1:8000/api/v1/health> → `{"status":"ok"}`
- OpenAPI: <http://127.0.0.1:8000/openapi.json>、対話ドキュメント: <http://127.0.0.1:8000/docs>

どちらも `127.0.0.1` のみにbindします。停止は各ターミナルで Ctrl+C。
Viteはポート5173が使用中なら失敗し、自動で別ポートに切り替えません。
APIへの通信は相対パス `/api` を使い、Viteのproxyで8000へ転送します。
`localhost` ではなく上記URLを使用してください。APIは許可外Host/Originを拒否し、CORSは追加しません。
未認証のためbind先の変更・LAN接続・ポート転送・公開は行いません。

### 検査・テスト

```sh
cd backend
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest
```

```sh
cd frontend
npm run lint
npm run typecheck
npm test
npm run build
```

`npm run test:watch` でVitestを監視実行できます。TypeScriptはstrictモードです。
FullCalendarのテストはCIで `TZ=UTC` と `TZ=America/Los_Angeles` の2環境から実行します。
業務画面は作成せず、テスト内の最小カレンダーで日本時間と終日予定の排他的終了を検証します。

実ブラウザの起動確認（backend/frontendのサーバーを停止してから実行）：

```sh
cd frontend
npx playwright install chromium
npm run test:e2e
```

Linuxで共有ライブラリが不足する場合は `npx playwright install --with-deps chromium` を実行します（OSパッケージ導入に管理者権限が必要）。
PlaywrightがAPIとViteをループバックに起動し、Chromiumで画面表示・proxy経由のhealth応答を検証して終了します。
`npm run preview` はビルド済み静的ファイルの確認用で、API proxyはありません。API接続確認には `npm run dev` を使います。

GitHub ActionsはPRとmainへのpushで同じ静的検査、空でないAPI/UIテスト、ビルド、ブラウザ起動テストを実行します。
実行結果と未検証事項は [検証記録](docs/verification.md)、仕様との差分は [設計判断](docs/decisions.md) に残します。

## 開発の進め方

作業ブランチ（例：`feat/LS-02-development-setup`）を使い、原則1 Issueを1 PRで進めます。変更内容、実施した検証、未完了事項をPRに記録します。最初のMVPでは公開・デプロイを行いません。

仕様の変更・判断は `docs/decisions.md` に記録します。
