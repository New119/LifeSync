# LifeSync

**LifeSync** は、カレンダーと家計管理を1つにまとめるWebアプリの個人開発プロジェクトです。最初は自分専用のローカルMVPを作り、将来は認証を導入して複数ユーザー向けに一般公開することを目指します。

> **現在の状態：自分用（Tailscale経由のスマホ利用）として機能はひととおり完成、一般公開（LS-18）は未着手**。日本時間のカレンダーと予定CRUD、収支CRUD・予定との紐付け、ホームの月次指標・カテゴリ別支出、月間予算に加え、シフトとバイト給与の見込み・確定（LS-23〜27）、カード払いの引き落とし日計上（LS-15）、定期支払い・定期収入の自動記録（LS-16）、時間割の固定予定と出席率、SQLiteの検証付きバックアップ/復元を利用できます。開発用のlocalモードはPC内（127.0.0.1）専用で、スマホ実機からはTailscale経由のremoteモード（パスワード＋二段階認証）で使います。PostgreSQL対応と複数ユーザーの公開モード（LS-17）は実装・検証済みですが、公開先が未決のため一般公開はしていません。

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
- [GitHub Issues](../../issues) — LS-01〜LS-27の作業計画（未完了はLS-18のみ）

## AIエージェント開発環境

- [設計と実績の記録](docs/agent-env/design.md) — AIエージェント開発環境の設計と運用実績
- [トークンコスト計測](docs/agent-env/measurement.md) — エージェント作業のトークンコストの計測結果
- [lifesync-agentプラグイン](plugins/lifesync-agent/) — LifeSync向けのClaude Codeプラグイン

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

health APIの起動には環境変数は不要です。DBの作成は次の手順で明示的に行い、アプリ起動時には行いません。

### DBのマイグレーション・初期化

リポジトリ直下の `.env.example` を `.env` にコピーします（PowerShell: `Copy-Item .env.example .env`、bash: `cp .env.example .env`）。
`cd backend` の後、`uv run python -c "import uuid; print(uuid.uuid4())"` でUUIDを一度だけ生成し、ルート `.env` の `LOCAL_USER_ID` に保存します。同じDBを使う間はこのIDを維持してください。変更すると別ユーザーとして初期化されます。

```sh
cd backend
uv run alembic upgrade head
uv run alembic current
uv run alembic history
uv run python -m app.db.seed
uv run python -m app.db.seed
uv run alembic check
```

初期化は1人のローカルユーザーと支出8・収入3カテゴリ（収入は給与・バイト収入・その他収入）を作成し、再実行では重複せず既存の値も上書きしません。金額・取引履歴は登録しません。`LOCAL_USER_ID` 未設定・不正UUIDなら初期化は失敗します。

`DATABASE_URL` 省略時は作業ディレクトリに依存せず、リポジトリ直下の `data/lifesync.db` を使います。別のローカルDBを使う場合は `.env` に `DATABASE_URL` を設定します。SQLiteの絶対パスURLはLinuxでは `sqlite:////absolute/path/db.sqlite3`、Windowsでは `sqlite:///C:/path/db.sqlite3` です。親ディレクトリはDB接続の準備時に作成します。

SQLiteは各接続で外部キーを有効化し、busy_timeoutを5000msに設定します。同期Sessionを使用し、WALは有効化しません。DBはローカルディスクに置いてください。`.env` と `data/` はGit対象外です。

スキーマ変更はモデル更新と `uv run alembic revision --autogenerate -m "変更の説明"` で履歴を追加し、生成内容をレビューしてから適用します。既存の適用済みリビジョンを編集しません。`alembic check` でモデルとの差分を検出できます。テストは `tmp_path` の独立DBへマイグレーションし、開発DBを削除しません。PostgreSQL（16で検証）でもマイグレーションと全テストが動きます（LS-17）。SQLiteからのデータ移行は下の「PostgreSQLへの移行（LS-17）」を参照してください。

PostgreSQLでテストする場合は、データベースを作成できるロールの接続先を指定します。テストごとに新しい空のデータベースを作り、終了時に削除します（指定したデータベース自体には書き込みません）。

```sh
cd backend
LIFESYNC_TEST_POSTGRES_URL=postgresql+psycopg://user:password@127.0.0.1:5432/postgres uv run pytest
```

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
- 現在ユーザー: <http://127.0.0.1:8000/api/v1/me>（DB初期化とLOCAL_USER_ID設定後）

どちらも `127.0.0.1` のみにbindします。停止は各ターミナルで Ctrl+C。
Viteはポート5173が使用中なら失敗し、自動で別ポートに切り替えません。
APIへの通信は相対パス `/api` を使い、Viteのproxyで8000へ転送します。
`localhost` ではなく上記URLを使用してください。APIは許可外Host/Originを拒否し、CORSは追加しません。
未認証のためbind先の変更・LAN接続・ポート転送・公開は行いません。

### バックアップと復元（LS-13）

DBには個人の予定・家計データが入ります。定期的にバックアップを取り、別のディスクなど安全な場所にもコピーしてください。バックアップはGitへ入れず、共有しないでください。目安は1日1回・7世代保持です。

すべて `backend` で実行します。対象は `.env` の `DATABASE_URL`（省略時は `data/lifesync.db`）です。

```sh
cd backend
# バックアップ（既定の保存先はDBと同じ場所の backups/、7世代を残して古いものを削除）
uv run python -m app.db.backup create --keep 7
# バックアップの検査（SHA-256・整合性・外部キー・件数/金額）
uv run python -m app.db.backup verify ../data/backups/lifesync-20261128-120000.db
# 別パスへ復元して確認（既存ファイルは上書きしない）
uv run python -m app.db.backup restore ../data/backups/lifesync-20261128-120000.db --target ../data/restore-check.db
```

- `create` はSQLiteのbackup APIで、1つの読取トランザクション内の整合したスナップショットをコピーします。APIの起動中でも実行できます（コピー中の数ミリ秒〜数秒は書込みが待たされます）。DBファイルを直接コピーしないでください。
- 各バックアップ `lifesync-YYYYMMDD-HHMMSS.db`（日本時間）の横に、件数・月別の収入/支出合計・予算・SHA-256を記録した同名の `.json` を保存します。コピーするときは両方を一緒に扱ってください。Linux/macOSでは所有者だけが読める権限（600）にします。
- 作成後に `integrity_check`・`foreign_key_check` を行い、元DBと件数・金額が一致しない場合は失敗として終了コード1を返し、不完全なファイルを残しません。`--keep` を省略すると古い世代は削除しません。削除対象はこのツールの命名に一致するファイルだけです。
- 毎日自動で取る場合は、Windowsのタスクスケジューラやcronから上の `create --keep 7` を実行します（v0.1では自動登録しません）。

**使用中のDBを置き換える復元**は、APIを停止してから `--replace` を明示します。置き換える前に現在のDBを `backups/` へ自動でバックアップし、復元後に件数・金額の一致を検査します。

```sh
cd backend
uv run python -m app.db.backup restore ../data/backups/lifesync-20261128-120000.db --target ../data/lifesync.db --replace
uv run alembic upgrade head   # 古いマイグレーション版のバックアップだった場合（コマンドが案内します）
```

`.env` の `LOCAL_USER_ID` はバックアップ時と同じ値にしてください。異なると別ユーザーとして扱われ、復元したデータが表示されません。SHA-256やmanifestが一致しないバックアップ、このバージョンが知らないマイグレーション版のバックアップは復元しません。

### スマホから使う（Tailscale・LS-14）

外出先のスマホから使うときは、自宅PCでLifeSyncを動かし、[Tailscale](https://tailscale.com/)（自分の端末だけが参加できるVPN）経由でHTTPS接続します。インターネットには公開しません。アプリ側でもパスワードと二段階認証（認証アプリの6桁コード）でログインします。

**1回だけの準備**

1. DBを最新にします（認証用テーブルを追加するマイグレーション0002）。
   ```sh
   cd backend
   uv run alembic upgrade head
   ```
2. ログイン情報を設定します。パスワード（12〜128文字）を2回入力すると「キー」が表示されるので、スマホの認証アプリ（Google Authenticator、Microsoft Authenticatorなど）で「セットアップキーを入力」→「時間ベース」で登録し、表示された6桁を入力します。キーは他人に見せないでください。
   ```sh
   uv run python -m app.auth_admin setup
   ```
3. Tailscaleのアカウントを作り、**PC（Windows）とスマホ**にTailscaleアプリを入れて同じアカウントでログインします。管理画面（login.tailscale.com）の DNS で MagicDNS と「HTTPS Certificates」を有効にします。HTTPS証明書を使うとPCの端末名が公開の証明書ログに載るため、個人情報を含まない端末名にしてください。
4. フロントをビルドします（remoteではFastAPIがビルド済み画面を配信し、Viteは使いません）。
   ```sh
   cd frontend
   npm run build
   ```
5. ルートの `.env` に次を追加します。URLはPCのTailscale名（`tailscale status` や手順7の表示で確認）です。
   ```sh
   ACCESS_MODE=remote
   PUBLIC_ORIGIN=https://あなたのPC名.あなたのtailnet名.ts.net
   ```

**起動と接続**

6. APIを起動します。remoteではログイン情報・`PUBLIC_ORIGIN`・ビルド済み画面がそろっていないと起動を拒否します。bind先は常に `127.0.0.1` です。
   ```sh
   cd backend
   uv run --locked python -m app
   ```
7. Windows の PowerShell で、tailnet内だけにHTTPSで中継します（`--bg` でPC再起動後も継続）。**`tailscale funnel` は使わないでください**（インターネット全体に公開されます）。
   ```powershell
   tailscale serve --bg 8000
   tailscale serve status    # 「Available within your tailnet」と https://…ts.net を確認
   ```
8. スマホのTailscaleを接続した状態で、SafariまたはChromeで `https://あなたのPC名.….ts.net` を開き、ログインします。

- PCがスリープ・電源オフのときは使えません。PCでも同じURLを開いて使います（remote中は `http://127.0.0.1:5173` の開発画面は使えません）。
- 中継の停止は `tailscale serve reset`。開発に戻すときは `.env` の `ACCESS_MODE` を外して（または `local`）APIを再起動します。
- ログインは最終操作から14日、ログインから最長30日で切れます。5回続けて失敗すると15分（以後は倍、最大24時間）ロックされます。
- **スマホや認証アプリを紛失したら**、PCで `uv run python -m app.auth_admin setup --reset`（パスワードとキーを再設定し全端末をログアウト）を実行します。全端末のログアウトだけなら `revoke-sessions`、状態確認は `status` です。
- パスワードのハッシュと二段階認証のキーはDBに保存されるため、バックアップにも含まれます。バックアップはLS-13のとおり他人と共有しないでください。
- APIをWSLで動かしWindowsのTailscaleから中継する構成を想定しています。つながらない場合は `tailscale serve status` の転送先が `http://127.0.0.1:8000` か、PCのブラウザで `http://127.0.0.1:8000/api/v1/health` が開けるかを確認してください。

### PostgreSQLへの移行（LS-17）

SQLiteのDBを空のPostgreSQLへ移し、両方が一致することを確かめるツールです。実データの移行は公開先が決まってから行います（LS-18）。それまでは `--rehearsal` で試すだけにしてください。手順の詳細と考え方は [設計書](docs/LifeSync_postgres_multiuser_design.md) の4章にあります。

1. APIを止める（書き込みを止める）。
2. `uv run python -m app.db.backup create` でバックアップを取り、`verify` で検査する。
3. 空のPostgreSQLデータベースを用意し、マイグレーションを適用する。
   ```sh
   cd backend
   DATABASE_URL=postgresql+psycopg://user:password@host:5432/lifesync uv run alembic upgrade head
   ```
4. まずリハーサル（検査まで行い、必ず巻き戻す）。問題なければ本番の移行。
   ```sh
   uv run python -m app.db.migrate_to_postgres --source ../data/lifesync.db --target postgresql+psycopg://user:password@host:5432/lifesync --rehearsal
   uv run python -m app.db.migrate_to_postgres --source ../data/lifesync.db --target postgresql+psycopg://user:password@host:5432/lifesync --report ../data/migration-report.json
   ```
5. `.env` の `DATABASE_URL` をPostgreSQLに変えて起動し、画面で件数と今月の集計を確認する。

- 移行元のSQLiteは読み取り専用で開き、変更しません。移行先は1つのトランザクションで書き、全テーブルの件数・ID・全列の値と、月別の収入/支出・カテゴリ別支出・カードの請求・予算の合計が両方で一致したときだけ確定します。合わなければ巻き戻し、移行先は空のままです。
- 移行先が空でない、どちらかのマイグレーション版が最新でない場合は何もせずに失敗します。
- **元に戻す**：APIを止め、`DATABASE_URL` を元のSQLiteへ戻して起動します。PostgreSQLで書き込みを再開した後に戻すと、その後の書き込みは失われます（逆向きの移行はありません）。
- 報告のJSONは件数・合計・ハッシュだけで、メモや名前などは含みません。パスワードを含むURLをシェルの履歴に残したくない場合は、環境変数に入れて `--target "$TARGET_URL"` のように渡してください。

### 複数ユーザーの公開モード（LS-17・まだ公開しません）

`ACCESS_MODE=public` にすると、誰でもメールアドレスで登録できるモードになります（登録→確認メールのリンク→ログイン、パスワードの再設定、任意の二段階認証）。PostgreSQLが必要です。メール送信サービスと公開先はLS-18で決めるため、今はPC内の試用（`PUBLIC_ORIGIN=https://127.0.0.1:…`、`EMAIL_BACKEND=console` でリンクがサーバーのログに出ます）でしか起動しません。`local`・`remote`（Tailscale）の使い方は変わりません。

今のアカウントを公開モードで使うときは、ログイン用のメールアドレスを設定します（データ・パスワード・二段階認証はそのまま）。

```sh
cd backend
uv run alembic upgrade head
uv run python -m app.auth_admin set-email you@example.com --verified
```

### 共通UI基盤（LS-08）

`/`（ホーム）、`/calendar`（カレンダー）、`/transactions`（家計簿）、`/budget`（予算）を再読込なしで移動できます。不明なURLは共通404からホームへ戻れます。4画面から予定・収支・月次集計・予算を利用できます。API接続確認は共通フッターに表示します。

- PC（1024px以上）：224pxサイドバー。768〜1023px：ヘッダーのメニューボタンで開閉。767px以下：safe areaを考慮した下部4項目ナビ。
- 月は `?month=2026-11`、カレンダーは `?date=2026-11-12&view=month`、家計簿は `?month=2026-11&type=expense`。画面上の操作でURLが更新され、再読込・戻る・進むで復元します。カレンダー表示の週・日選択はPCに配置します。
- 欠落・不正値はAsia/Tokyoの今日・今月、月表示、全種別へフォールバック。URLの初期値を自動で書き換えず、同値更新では履歴を増やしません。家計簿の `category_id` / `event_id` / `unlinked` / `offset` も検索条件として復元し、それ以外の未知キーは保持するだけでAPIへ送りません。
- 共通部品は `src/components/layout/`（レイアウト・ナビ・ヘッダー・API状態）と `src/components/ui/`（ボタン・ラベル付き入力・選択・ダイアログ・アイコン）。URL状態の型付き読み書きは `src/lib/url-state.ts` から再利用します。
- `Dialog` は `open/onClose/title/description/isDirty` を受け取り、スマホでは全画面。未保存確認は閉じるボタン・Escapeで共通です。独自フッターは `footer={(requestClose) => ...}` を使い、キャンセルを `requestClose` に接続してください。保存成功時だけ親から `open=false` にします。
- キーボード用の本文スキップリンク、遷移後の見出しフォーカス、`aria-current`、ダイアログのTab循環・Escape・フォーカス復帰を備えます。「LifeSyncについて」でダイアログを確認できます。

`npm run test:e2e` はChromiumで幅320/360/375/390/768/1024/1440pxとキーボード操作を検証し、各幅の `home.png` / `dialog.png` をGit対象外の `frontend/test-results/` に保存します。WebKitでの追加確認は `npx playwright install --with-deps webkit` の後に `npx playwright test --browser=webkit`。いずれも両サーバーは127.0.0.1限定です。E2Eは起動ごとに一時SQLiteへマイグレーション・ダミーユーザー初期化を行い、既存API経由でテスト用の予定・支出を登録します。開発DBと.envは使用しません。実機スマホでの確認は未実施です。

### MVP検証・性能計測（LS-12）

`npm run test:e2e` は既定でブラウザTZをAsia/Tokyoにし、ブラウザ時計とテスト用APIの業務日を2026-11-14に固定します（テスト専用。開発/本番の時計は変わりません）。最大長・最大金額の表示、キーボードのみの主要操作、応答消失時の重複防止、3つのブラウザTZでの業務日付も検証します。T-01〜T-19・重要E2Eとテストの対応は `docs/LS-12-test-inventory.md`、実行結果は `docs/verification.md` を参照してください。

API性能はbackendで次を実行します。一時SQLiteへ収支1万件・予定2千件を作り、127.0.0.1のuvicornへ実HTTPで計測して、終了時にDBとサーバーを破棄します。開発DBは使いません。

```bash
cd backend
uv run python -m scripts.benchmark_api --output /tmp/ls12-perf.json
```

### カレンダー・予定管理（LS-09）

`/calendar?date=2026-11-22&view=month` で利用できます。開発DBは上記のマイグレーション・初期化とLOCAL_USER_ID設定を済ませてください。

- PCは月・週・日表示、前へ/次へ/今日、選択日入力、予定追加。スマホは月・日表示を切り替えられます。月表示は各日へ件数を表示し（タップは日付の選択のみ）、日表示は時間枠をタップするとその時刻で新規作成を開きます。下に選択日の一覧（開始〜終了時刻つき）と追加ボタンを置きます。PC用の週URLをスマホで開くと月表示を使い、URL値を保持します（LS-19）。
- 予定フォームは上部の「時間指定／終日」の2択で種類を切り替えます。新規は時間指定（日本時間9:00〜10:00）が初期値で、時間枠からはその時刻、PCの週/日表示の「終日」行からは終日で開きます。ホームの「予定を追加」からは日本時間の次の正時から1時間で開きます（LS-19）。
- FullCalendar **6.1.22** と既存Luxon **3.7.2** のプラグインでAsia/Tokyo・日本語・月曜始まりを固定。描画ライブラリは必要時に読み込み、共通画面と分割します。v7/Premiumは使いません。
- 予定追加またはPCの日付/時刻セルから登録し、予定/選択日一覧から詳細へ移動します。詳細では全期間の紐付き支出金額・件数と支出一覧を確認できます。LS-10で支出の追加・既存支出の紐付け・編集・解除・削除を追加しました。
- 終日フォームの終了日は「この日を含む」入力です。APIへは翌日を排他的end_dateとして送り、読み取り時に逆変換します。時刻は日本時間として秒・+09:00付きへ変換し、UTCのAPI出力も日本時間で表示します。変更しない日時はPATCHへ送らず元の精度を維持します。
- 一覧はFullCalendarの前後月セルを含む表示範囲を、limit=100で全ページ取得。取得中・0件・エラーと再試行を表示します。範囲変更時は前の通信を中止し、古い結果を採用しません。
- 更新・削除はexpected_version必須。409時は入力を保持し、最新状態の確認と明示的な再編集へ進めます。422は項目の近くへ安全なエラーを表示。POSTの結果不明時は自動再送せず、一覧確認を促します。保存中は終了操作を止め、成功後だけ画面を切り替えます。
- 削除確認では「予定を削除しても収支の記録は残り、紐付けだけ解除されます。」と説明し、既存APIの解除処理を使います。フロントから取引は削除しません。
- 共通Dialogを再利用し、未保存確認・キーボード・フォーカス復帰に対応。削除で元の操作要素が消えた場合は予定追加へ戻します。スマホではVisualViewportの変化に合わせて全画面Dialogの高さを調整し、内部スクロールと保存領域を確保します。実機の仮想キーボード確認は未実施です。

実装は `src/features/calendar/`、共通Dialog/Input/Textareaは `src/components/ui/` にあります。予定フォーム・カレンダーの画像もGit対象外の `frontend/test-results/` に保存されます。

### 家計簿・予定との紐付け（LS-10）

`/transactions?month=2026-11&type=expense` で、初期カテゴリを含めて初期化したDBを利用します。追加ライブラリはありません。

- PC（1024px以上）は表、1023px以下は日付ごとのカードと詳細ダイアログ。月・種別・カテゴリ・予定（未紐付けを含む）を絞り込み、50件ずつページを送れます。合計はAPIの検索結果全件の `income_yen` / `expense_yen` を使います。
- URLの `type` をAPIの `kind` に変換し、「すべて」は省略します。`category_id` / `event_id` はUUID、`unlinked=true` は予定未指定時だけ、`offset` は0以上の安全な整数・50の倍数として扱います。月や条件の変更で先頭ページへ戻り、再読込・戻る/進むに対応します。
- 収入・支出の追加/編集は整数円1〜999,999,999円、JSTの今日以前の取引日、種別に合うカテゴリ、支払方法4種、メモ500文字。取引日の初期値は予定日にかかわらずJSTの今日です。支出から収入へ変える場合は予定を解除し、収入カテゴリを選び直します。
- `GET /api/v1/categories?kind=expense`（kind省略可）は現在ユーザーのカテゴリを `{"items":[{"id":"UUID","name":"カテゴリ名","kind":"expense","sort_order":0}]}` で返します。sort_order・id昇順。書き込み操作はありません。UIは名前・UUIDをAPIから取得します。
- 予定詳細の「支出を追加」は表示中の予定を固定。「既存の支出を紐付ける」は対象月の未紐付け支出だけを検索して確認後にPATCHします。別予定への付け替えは家計簿の編集から、検索月を指定して行います。
- 解除・付け替えは `expected_version` と `event_id` だけのPATCHです。金額・取引日・カテゴリと月次計上を維持し、取引を増やしません。取引自体の削除には別の不可逆操作の確認を表示します。予定の削除では取引を保持します。
- 予定詳細の支出一覧はmonthを指定せず全期間を50件ずつ表示します。全期間合計・件数は既存の予定詳細APIを使い、ページ合計に置き換えません。一覧APIとのずれがあれば再取得できます。
- 保存成功後は共有の更新通知で家計簿・予定・支出一覧と全件合計を再取得し、付け替えでは新旧両方の予定詳細も取得します。古い検索応答を破棄し、409は入力を保持して最新状態の確認・明示的な再編集へ進みます。422は安全な項目エラー、通信結果不明のPOSTは自動再送しません。
- 共通Dialogを入れ子でも使えるよう拡張し、最前面だけのTab循環・Escape、親へのフォーカス復帰、最後のDialogを閉じるまでの背景スクロール禁止に対応しています。保存中は閉じる操作と二重送信を止めます。

実装は `src/features/transactions/`、カテゴリ型は `src/types/categories.ts`、読み取り専用APIは `backend/app/api/categories.py` です。取引・予定のAPI契約とDBスキーマ、認証・Host/Origin制限は維持しています。

### ホーム・月間予算・カテゴリ別支出（LS-11）

ホーム `/` と予算 `/budget` は `?month=2026-11` で対象月を保持します。前月・翌月・当月・月入力、再読込、ブラウザの戻る/進むに対応します。

- ホームは既存の月次APIから月間収入・支出・収支・予算残額を取得します。未取得は「未取得」、予算なしは「未設定」と表示します。
- カテゴリ別支出は同じAPI内訳をRechartsの横棒グラフと表に渡し、表のカテゴリ名から対象月・支出・カテゴリで絞った家計簿へ移動できます。支出0件ではグラフを描かず空状態を表示します。
- 直近予定は集計月と独立し、現在から7日後の同時刻までの予定と進行中の予定を日本時間で表示します。終日予定の終了は排他的です。日付順に並べ、カレンダーへのリンクを提供します。
- ホームの予定・収入・支出追加は既存フォームを再利用します。過去月を表示していても新規入力の日付は日本時間の今日です。保存後は表示中の集計・予定をAPIから再取得します。
- 予算は月全体に1件、0〜999,999,999円の整数を登録・編集・削除できます。削除は確認後に行い、取引や予定は保持します。未設定・0円・超過を区別し、正の予算だけ消化率を表示します。100%を超える消化率を数値で示し、バーの描画は100%までです。
- 更新・削除は既存APIのexpected_versionを送ります。競合・通信結果不明では入力を保持して再送を止め、最新状態の確認と明示的な再編集へ進みます。保存中は二重送信と閉じる操作を無効にします。
- 共通Dialog・URL状態・レスポンシブレイアウトを利用し、スマホは指標2列と縦配置、PCは指標4列とグラフ/予定2列です。

実装は `src/features/dashboard/`、共通の再取得通知と読取フックは `src/lib/data-resource.ts` にあります。バックエンドAPI・型・スキーマと依存ロックの変更はありません。

### API共通基盤（LS-04）

`/api/v1/me` は設定の `LOCAL_USER_ID` からDBのユーザーを取得し、`id / display_name / timezone / currency` だけを返します。ヘッダーによるユーザー切替はありません。未知のクエリ（`user_id` 等）は422です。ID未設定・不正UUID・ユーザー不在・DB未初期化は内部設定を含まない503となります。healthは引き続きDB・設定に依存せず動作します。

今後のルートは `app.api.dependencies` の `CurrentUser` / `SessionDependency` を使用します。Sessionはリクエスト単位で共有され、処理終了時にcloseし未コミット分をrollbackします。自動commitは行わず、サービスがトランザクションの完結を担います。Engineは必要時に作成し終了時にdisposeします。DB接続設定変更後はサーバーを再起動してください。

詳細取得は `get_owned(session, Model, id, current_user)`、一覧は `owned_select(Model, current_user)` を使い、必ず所有者で絞ってから追加条件を適用します。他所有者と不存在はいずれも同じ404です。入力は `InputModel`（未知フィールド拒否・strict）を継承し、許可する業務項目だけを定義します。`user_id` や監査列は追加しません。日付等のJSON入力形式は実装するAPIで個別に設計してください。

APIエラーは `{"error":{"code":"…","message":"日本語メッセージ","fields":[],"request_id":"UUID"}}` に統一します。400/403/404/409/422/500/503に加え、メソッド不許可は405、変更系の非JSONは415です。422のfieldsには項目パスと安全な共通メッセージを返し、入力値・SQL・例外本文を返しません。OpenAPIとフロントの `src/types/api.ts` に型を定義しています。

サーバーが発行した `X-Request-ID` はエラー本文にも含まれます。クライアント指定のIDは採用しません。共通エラーログはrequest_id・code・statusだけを記録します。

Hostは `127.0.0.1`（ポートなし/8000/5173）、Originは `http://127.0.0.1:8000` / `http://127.0.0.1:5173` のみを許可します。OriginなしのローカルCLIは利用できます。接続元も127.0.0.1に制限し、重複Host/Originを拒否、転送ヘッダーはユーザー選択や接続元判定に使いません。POST/PUT/PATCH/DELETEは `application/json` 必須（charsetパラメータ可、空bodyのDELETEも同様）です。

これはローカル専用の仕組みです。reverse proxy経由の公開や認証の代用に使用しません。認証方式・公開範囲は未決のままです。テスト用ルートは独立したテストアプリだけに登録し、実アプリには公開しません。

### 予定API（LS-05）

DB初期化・LOCAL_USER_ID設定後、`/docs` またはHTTPクライアントから使用できます。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/events?from=2026-11-01&to=2026-12-01` | 200、items/total/limit/offset |
| POST | `/api/v1/events` | 201、作成した予定 |
| GET | `/api/v1/events/{id}` | 200、予定＋全期間の紐付け支出合計・件数 |
| PATCH | `/api/v1/events/{id}` | 200、更新した予定 |
| DELETE | `/api/v1/events/{id}?expected_version=1` | 204、本文なし |

POST例（時刻付き）：

```json
{"title":"外出","all_day":false,"start_at":"2026-11-22T10:00:00+09:00","end_at":"2026-11-22T12:00:00+09:00","start_date":null,"end_date":null,"note":""}
```

終日は `all_day:true`、`start_date:"2026-11-22"`、`end_date:"2026-11-23"`、日時2項目はnullにします。終了日は含まず、この例は11/22だけの予定です。日付はYYYY-MM-DD、時刻は秒・UTCオフセット必須のRFC3339（小数秒は最大6桁）。保存はUTC、出力時刻はZ表記です。終日は日付のまま保持します。

検索はJSTの00:00を境界とする半開区間です。開始日が範囲外でも期間が重なれば取得します。最大93日、limitは既定50・最大100、offsetは0以上。totalはページ外を含む所有者・期間一致件数です。一覧順は暫定で作成日時降順・同値時id降順です。

PATCH例は `{"expected_version":1,"title":"変更"}`。未指定項目は保持し、nullは期間のnullable項目だけに指定できます。種別を切り替えるときはall_dayと期間4項目をすべて送り、不要な側をnullにします。変更項目なしのPATCHは422です。id・user_id・監査日時・version・集計値は入力できません。

更新・削除にはexpected_versionが必須です。SQLiteの整数範囲に合わせ、expected_versionは1〜9223372036854775806、offsetは0〜9223372036854775807です。古いversionは409、他所有者・不存在は404です。削除も `Content-Type: application/json` を必ず付けてください（空body可）。予定削除では取引自体は残し、紐付けだけを同一トランザクションで解除して取引のversionとupdated_atを更新します。途中失敗では全操作をrollbackします。

予定詳細の `linked_expense_total_yen` / `linked_expense_count` は全期間の支出が対象です。LS-06で収支APIを通した登録・編集・削除・予定削除との結合も検証しています。フロントの型は `src/types/events.ts`、API契約は実行中のOpenAPIを参照してください。

### 収支API（LS-06）

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/transactions?month=2026-11` | 200、一覧・全件件数・検索結果合計 |
| POST | `/api/v1/transactions` | 201、登録した取引 |
| GET | `/api/v1/transactions/{id}` | 200、取引詳細 |
| PATCH | `/api/v1/transactions/{id}` | 200、更新した取引 |
| DELETE | `/api/v1/transactions/{id}?expected_version=1` | 204、本文なし |

POST例（category_idは初期化済みの自分の支出カテゴリUUIDに置き換えます）：

```json
{"kind":"expense","amount_yen":1200,"occurred_on":"2026-11-12","category_id":"カテゴリのUUID","payment_method":"credit_card","event_id":null,"note":"昼食"}
```

金額は1〜999,999,999の整数円のみ。0・負数・小数（1.0も含む）・真偽値・数値文字列・nullを拒否します。取引日はYYYY-MM-DDの実績日で、JSTの今日までを許可し、UTC日時へ変換しません。カード利用でも購入日を使い、引き落としの取引を追加生成しません。支払方法はcash/bank/credit_card/other、メモは最大500文字です。

カテゴリは自分のものかつkindが一致する必要があります。カテゴリ・予定の他所有者/不存在は404、カテゴリ種別不一致やincomeの予定紐付けは422です。認可・設定を変えるクライアント入力はありません。

検索はmonth（YYYY-MM）・kind・category_id・event_id・unlinked・limit・offsetに対応します。通常monthは必須ですが、event_idを指定する場合だけ省略でき全期間を取得できます。unlinked=trueはevent_id=nullの収入・支出を返し、event_idとの併用は422です。limit既定50・最大100、offset既定0。並び順はoccurred_on降順、created_at降順、id降順です。

一覧はitems/total/limit/offsetに加え `income_yen` / `expense_yen` を返します。件数と合計はページ外も含む検索条件に一致する全取引が対象で、他所有者は含みません。月次サマリーAPIや口座残高を表すものではありません。

PATCH例は `{"expected_version":1,"amount_yen":800}`。未指定項目は保持し、event_idだけnullで解除できます。予定の新規紐付け・付け替え、kind/category変更後の最終状態も同じトランザクションで検証します。expense→incomeへ変更する場合は収入カテゴリを指定し、紐付きならevent_id:nullも同時に送ります。自動解除で不正入力を補正しません。

更新・削除は予定APIと同じversion条件を使い、古いversionは409、失敗時は監査日時・versionを含めrollbackします。DELETEはJSONヘッダー必須・空body可。取引削除では予定を消しません。予定削除では取引が保持され紐付けだけ外れ、取引versionが増加するため、開いていた取引の編集には最新値の再取得が必要です。API型は `src/types/transactions.ts` を参照してください。

### 月間予算・月次集計API（LS-07）

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/budgets/2026-11` | 200、monthとbudget（未設定はnull） |
| PUT | `/api/v1/budgets/2026-11` | 新規201／更新200、予算オブジェクト |
| DELETE | `/api/v1/budgets/2026-11?expected_version=1` | 204、本文なし |
| GET | `/api/v1/summaries/monthly?month=2026-11` | 200、月次収支・予算・カテゴリ別支出 |

monthは厳密なYYYY-MM。予算作成は `{"amount_yen":30000,"expected_version":null}`、更新は `{"amount_yen":35000,"expected_version":1}` を送ります。expected_versionの省略は422、更新対象なしは404、重複作成・古いversionは409です。金額は0〜999,999,999の整数のみ許可し、小数・bool・文字列・null・管理項目を拒否します。DELETEもJSONのContent-Typeとexpected_versionが必須です。

GETは `{"month":"2026-11","budget":null}` またはbudgetに予算オブジェクトを返します。PUTは予算オブジェクトを直接返します。予算オブジェクトにはid/user_id/month_start/amount_yen/created_at/updated_at/versionが含まれ、month_startは月初、監査日時はUTCです。所有者はサーバー設定の現在ユーザーから取得します。翌月へ繰り越さず、予算削除でも取引は保持します。

月次集計はmonth/timezone/currency、income_yen（収入）、expense_yen（支出）、balance_yen（収入−支出）、budget_yen、remaining_yen（予算−支出）、budget_usage_rate（支出÷予算）、by_categoryを返します。balance_yenは月間収支であり、銀行口座残高ではありません。金額の保存・SUM・差分は整数円です。消化率のみ浮動小数点で計算し、APIでは丸めません。

予算未設定ではbudget_yen/remaining_yen/budget_usage_rateの全てがnullです。0円予算はbudgetオブジェクトを持ち、budget_yen=0、remaining_yen=0−支出、消化率だけnullです。正の予算では消化率を計算し、超過した残額は負数、消化率は1を超える値を保持します。空月の収支は0、カテゴリ内訳は空配列です。

by_categoryはcategory_id/name/amount_yenを持ち、支出があるカテゴリのみを支出額降順・sort_order昇順・id昇順で返します。内訳合計はexpense_yenと一致します。取引日occurred_onを日付のまま月初以上・翌月初未満で検索し、予定日・監査日時・カード引落日は使いません。9999-12では表現上限まで検索します。予定に紐付いた支出も元の取引を1回だけ集計します。

月次の全SELECTは明示的な1つの読取トランザクションで行います。SQLite接続のautocommit=Falseにより実際のDBトランザクションとスナップショットを維持します。予算はUNIQUE(user_id, month_start)、更新・削除は所有者/月/versionを条件にした原子的操作で競合を検出し、失敗はrollbackします。DBスキーマ・WAL設定・依存関係は変更していません。型は `src/types/budgets.ts` / `src/types/summaries.ts`、契約は `/openapi.json` を参照してください。

### 勤務先API（LS-24）

シフト管理・バイト収入（[設計書](docs/LifeSync_shift_income_design.md)）の最初の段階です。画面はまだなく（LS-26）、シフトや給与見込みもまだありません（LS-25以降）。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/employers` | 200、items/total/limit/offset（登録順。`include_archived=true` でアーカイブ済みも含む） |
| POST | `/api/v1/employers` | 201、勤務先 |
| GET | `/api/v1/employers/{id}` | 200、勤務先 |
| PATCH | `/api/v1/employers/{id}` | 200、勤務先（部分更新、`expected_version` 必須） |
| DELETE | `/api/v1/employers/{id}?expected_version=1` | 204、本文なし |

作成に必須なのは `name`（1〜60文字、同じユーザー内で重複不可＝409）、`hourly_wage_yen`（1〜99,999）、`closing_day`・`pay_day`（1〜31、月の日数を超えたら月末）、`pay_month_offset`（0=当月・1=翌月・2=翌々月）です。当月払いは、どの月でも給料日が締め日より後になる設定だけを受け付けます（例：20日締め当月15日払いは422）。

深夜・休日・時間外の割増、交通費、端数処理は**勤務先ごとの入力値**で、法令の値を既定値にしていません。省略時は割増なし・交通費なし・四捨五入です。割増率はベーシスポイント（2500＝25%）、深夜帯は日本時間の `"HH:MM"`、休日の曜日はISO番号（1=月〜7=日）の配列です。割増を有効にしたときは対応する値が必須で、休日割増は率（`holiday_premium_bp`）か時給加算（`holiday_add_yen_per_hour`）のどちらか一方です。給与の収入カテゴリ `default_income_category_id` は省略すると「バイト収入」になり、自分の収入カテゴリだけを指定できます（支出カテゴリは422、他人のカテゴリは404）。

PATCHで割増をOFFにしても値は残ります。値を消すときは `null` を送ります（`null` にできるのは割増・交通費の数値と深夜帯の時刻だけ）。変更後の全体を作成時と同じ規則で検証し、違反すれば何も変更せず422です。古いversionは409、他人の勤務先は404です。退職した勤務先は削除せず `is_archived: true` にできます。型は `src/types/employers.ts`、契約は `/openapi.json` を参照してください。

**既存DBの更新**：マイグレーション0003で `employers` テーブルを作り、既存ユーザーに収入カテゴリ「バイト収入」を追加します（給与の次。初期値どおりの並び順なら「その他収入」を1つ後ろへずらします）。取引は変更しません。適用前にバックアップを取ってください。

```sh
cd backend
uv run python -m app.db.backup create --keep 7
uv run alembic upgrade head
```

0003を戻す（`uv run alembic downgrade 0002`）と**勤務先の設定はすべて削除**され、「バイト収入」カテゴリも削除されます。「バイト収入」の収支が1件でもあれば、データを守るためダウングレードは失敗します。バックアップは `employers` があれば件数も記録・検証し、0002以前のバックアップもそのまま検証・復元できます。

### シフトAPIと給与見込み（LS-25）

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/shifts?from=2026-12-01&to=2027-01-01` | 200、範囲と重なるシフト（開始順、最大93日、`employer_id` で絞込可） |
| POST | `/api/v1/shifts` | 201、`{shift, warnings}` |
| POST | `/api/v1/shifts/bulk` | 201、複数日にまとめて登録（最大31日）`{items, warnings}` |
| POST | `/api/v1/shifts/copy-week` | 201、ある週（月曜始まり）のシフトを別の週へ複製 `{items, warnings}` |
| GET / PATCH / DELETE | `/api/v1/shifts/{id}` | 200 / 200 `{shift, warnings}` / 204 |
| GET | `/api/v1/employers/{id}/pay-periods?year=2026` | 200、その年に支給予定の給与期間ごとの見込み |
| GET | `/api/v1/payroll/monthly?month=2026-12` | 200、その月に支給予定の見込みの合計と勤務先別 |

シフトの時刻はオフセット付きRFC3339で秒は `00`、保存はUTCです。勤務日は開始時刻の日本時間の日付で、サーバーが決めます。長さは1分〜24時間です。休憩は時刻指定（最大3件、シフト内で重ならない）か分数（`break_minutes`）のどちらか一方で指定します。時給と休日扱いを省略すると、勤務先の現在の時給と休日の曜日設定を使います。同じ勤務先で時間が重なると422（一括登録は1件でも重なれば全件登録しない）、別の勤務先との重なりは登録したうえで `warnings` で知らせます。アーカイブ済みの勤務先には新しく登録できません。シフトがある勤務先は削除できず409になります（アーカイブしてください）。

一括登録は `start_time`/`end_time`（日本時間 `"HH:MM"`）で指定し、終了が開始以前なら翌日に終わるシフトになります。休憩の時刻も同じ考え方（開始より前の時刻は翌日）です。週の複製は時刻・休憩・時給・メモを引き継ぎ、休日扱いは複製先の曜日で決め直します。勤務先のPATCHで `hourly_wage_yen` と一緒に `apply_wage_to_unconfirmed_from`（日付）を送ると、その日以降のシフトの時給も新しい値にします。

**見込みの計算**（[設計書5章](docs/LifeSync_shift_income_design.md)）：1分単位・整数で計算し、給与期間ごとに1回だけ勤務先の端数処理で円に丸めます。深夜は日本時間の深夜帯との重なり、休日はシフトの休日扱い、時間外は同じ勤務先・同じ勤務日の合計が設定時間を超えた分で、割増は足し合わせます。休憩が分数だけの場合は、割増の高い時間から差し引きます（見込みを多く見せないため）。日付や締め日をまたぐシフトは、開始日の給与期間に全時間を数えます。交通費は出勤日数×金額または期間ごとの定額で、上限があれば上限までです。

見込みは保存せず、毎回シフトから計算します。**月間の収入・収支・予算・カテゴリ集計・家計簿には一切含めません**。応答には必ず `is_estimate: true` が付きます。支給予定日が今日（日本時間）以前の期間は `awaiting_confirmation`（確認待ち）になります。給与の確定はLS-27で追加します。型は `src/types/shifts.ts` / `src/types/payroll.ts`、契約は `/openapi.json` を参照してください。

**既存DBの更新**：マイグレーション0004で `shifts`・`shift_breaks` を作ります。既存データは変更しません。0004を戻す（`uv run alembic downgrade 0003`）と**シフトがすべて削除**されるので、先にバックアップを取ってください。

### シフト画面とカレンダー表示（LS-26）

ナビゲーションの「シフト」（`/work?month=2026-11`）で、勤務先とシフトを登録し、給与の見込みを確認できます。スマホの下部ナビは5項目です。

- **勤務先**：名前・表示色・時給・締め日・給料日を登録します。深夜・休日・時間外の割増、交通費、端数処理、給与を記録する収入カテゴリは「詳細設定」にあります。深夜割増を有効にすると、空欄に22:00〜5:00・25%が入りますが、一般的な例なので勤務先の就業規則・給与明細で確認してください。シフトがある勤務先は削除できないため、辞めた勤務先は「アーカイブ」にします。時給を変えるときは、登録済みのシフトにも新しい時給を適用する日を選べます。
- **シフト**：勤務先・勤務日・開始・終了（終了が開始以前なら翌日に終わる勤務）・休憩（分数または時刻）・時給・休日扱い・メモ。別の勤務先のシフトと重なると、保存後に知らせます。同じ勤務先で重なると保存できません。
- **まとめて登録**：その月の日付を複数選んで同じ時刻で登録するか、ある週のシフトを別の週へ複製します。ボタンに件数が出ます。1件でも重なる日があれば何も登録せず、重なる日を表示します。
- **給与の見込み**：その月に支給予定の給与を勤務先ごとに表示します。必ず「見込み」と表示し、点線の枠で実績と区別します。家計簿の収入・収支・予算には含まれません。支給予定日を過ぎた見込みには、実際の振込を家計簿に記録するよう案内します（給与の確定はLS-27）。

カレンダーには予定とシフトを重ねて表示します。シフトは白地に勤務先の色の太い左線と「勤務」ラベルで、色が分からなくても予定と区別できます。読み上げでは「シフト：勤務先名 時刻」と読みます。スマホの月表示では、勤務がある日に「勤務」の印が付きます。「シフトを重ねる」のチェックを外すと非表示になり、URLの `shifts=0` で保持します。予定とシフトは別々に取得するので、片方の取得に失敗しても、もう片方は表示したまま再取得できます。追加ボタンの隣の「＋ シフトを追加」から、選択日のシフトを登録できます。

### 給与の確定・取消API（LS-27）

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/employers/{id}/pay-periods/{period_start}` | 200、期間の見込み（確定済みならスナップショットと実際の収入）・紐付け候補 |
| POST | `/api/v1/employers/{id}/pay-periods/{period_start}/confirm` | 201、確定した期間 |
| POST | `/api/v1/pay-periods/{id}/unconfirm` | 200、取消結果（削除した収入のID） |
| GET | `/api/v1/payroll/awaiting` | 200、支給予定日を過ぎた未確定の期間（月を問わず） |

**確定**は、支給予定日が今日（日本時間）以前の期間だけできます。実際の振込額 `amount_yen` と振込日 `paid_on`（今日以前）を送ると、収入取引を1件作ります（カテゴリは勤務先の既定、通常は「バイト収入」、支払方法は銀行振込）。すでに家計簿へ手入力した収入がある場合は、代わりに `link_transaction_id` で紐付けます（新規作成と紐付けは同時に指定できません）。紐付けの候補は、支給予定日の前後7日にある、勤務先の既定カテゴリの未紐付けの収入です。総支給額 `gross_yen` と交通費 `commute_allowance_yen` は給与明細の値を任意で記録できます。

確定すると、その時点の見込みをスナップショットとして保存し、対象のシフトは見込みの計算から外れます。同じ期間の2回目の確定や、同時に確定した後の方は409で、収入は1件だけです。確定後に収入の金額や日付を家計簿で直しても構いません（実績は取引が正。スナップショットは変わりません）。確定済みの期間に後からシフトを足した場合、その期間は確定し直せない（409）ので、取消してから確定し直します。

**取消**は `expected_version` と、収入取引の `transaction_expected_version` が必要です。**取消すると、紐付いていた収入取引も家計簿から削除されます**（新規作成した収入も、紐付けた手入力の収入も）。取引が画面を開いた後に変更されていれば409で、何も変わりません。シフトは残り、見込みに戻ります。家計簿で確定済みの収入を削除した場合も、その期間は未確定に戻ります。確定済みの収入を支出に変えることはできません（422）。

取引の詳細 `GET /api/v1/transactions/{id}` には、確定した給与の収入なら `pay_period`（勤務先名・期間）が付きます。シフトの応答には確定済みかを示す `pay_period_id` が付きます。時給の一括適用は確定済みのシフトを変えません。

**既存DBの更新**：マイグレーション0005で `pay_periods`・`pay_period_shifts` と、取引の一意インデックスを追加します。既存データは変更しません。0005を戻すと**確定の記録がすべて削除**されます（収入取引とシフトは残ります）。

### 給与の確認画面（LS-27）

給料日が来たら、シフトから計算した見込みを見ながら、実際の振込額を家計簿に記録します。

- **ホーム**：支給予定日を過ぎた未確定の給与があると「給与の確認待ち（n件）」が出て、そこから確認できます。その月に支給予定の「支給見込み（未確定）」も表示しますが、月間の収入・収支には含めません。勤務先やシフトがなければ何も表示しません。
- **確認ダイアログ**（ホーム、または「シフト」画面の「確認して記録」）：見込みの内訳（勤務回数・時間・給与・交通費・総支給）を見ながら、口座に入った**振込額**と振込日を入力して確定します。すでに家計簿へ手入力した収入があれば、「家計簿の収入を紐付ける」で選べます（二重に記録しません）。給与明細の総支給・交通費も任意で残せます。支給予定日より前は確定できません。
- **確定済み**：「シフト」画面では緑の「確定済み」と実際の金額で表示し、見込みとの差も確認できます。「確定を取り消す」と、**家計簿の収入も削除されます**（元に戻せません）。削除される収入の日付・金額・カテゴリを表示してから実行します。家計簿で収入を変更した後に取り消そうとすると、最新の内容を確認するよう案内し、何も消しません。
- **家計簿**：確定した給与の収入を開くと「○○の給与（期間）」と表示し、削除時には給与の確定も取り消される旨を表示します。支出には変更できません。
- **カレンダー**：給料日に「給」の印を付け、選択日の欄に「○○の給料日（見込み ¥…・未確定）」または「（確定）」を表示します。見込みは点線で、実績と見た目を分けています。「シフトを重ねる」を外すと非表示になります。

### カードと引き落とし日の計上API（LS-15）

設計は [docs/LifeSync_card_payment_design.md](docs/LifeSync_card_payment_design.md)。**カードを指定したカード払いの支出は、購入日ではなくカードの引き落とし日の月に計上**します（月の支出・予算残額・カテゴリ別）。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET / POST | `/api/v1/cards` | 200 一覧（`include_archived=true` でアーカイブ済みも）/ 201 作成 |
| GET / PATCH / DELETE | `/api/v1/cards/{id}` | 200 / 200 / 204（請求があるカードは409。アーカイブを使う） |
| GET / POST | `/api/v1/card-statements` | 200 引き落とし月 `month=YYYY-MM` の請求一覧 / 201 請求を手動作成 |
| GET / PATCH / DELETE | `/api/v1/card-statements/{id}` | 200 利用の一覧付き / 200 / 204（利用が残っていれば409） |

- **カード**：表示名・末尾4桁（任意）・締め日（31は末日）・引き落とし月（翌月=1/翌々月=2）・引き落とし日。カード番号の全桁などは保存しません。設定を変えても、既にある請求は動きません。
- **取引**：支払方法がクレジットカードの支出に `card_id` を付けると、購入日と締め日から引き落とし月の請求を自動で決め（なければ作り）、その請求の引き落とし日を計上日 `booked_on` とします。加盟店の計上遅れなどは `billing_month`（`YYYY-MM`）で別の月を指定できます（購入日より前の引き落としは422）。更新で `card_id` を省略するとカードを保ち、`null` で外します。支払方法を変えた・収入にした取引は請求から外れます。応答には `booked_on` と `card`（カード名・請求・引き落とし日）が付きます。
- **集計**：月次集計と家計簿の一覧 `?month=` は計上日の月で数えます（カレンダーの日ごとの金額は `date_basis=occurred_on` で購入日の月を取得します）。カードを指定していないカード払いや、既存の取引は今までどおり購入日です。
- **請求**：カード会社の確定額 `confirmed_amount_yen`（任意）と、記録した利用の合計 `recorded_total_yen`・差 `difference_yen` を返します。確定額と支払済み `paid_on` は記録だけで、**収支・予算には加算しません**。引き落としを別の支出として家計簿に入れると二重計上になるので入れないでください。引き落とし日は請求の月の中で変更でき、その請求の利用の計上日も一緒に動きます。利用がなくなり、確定額も支払済みもない請求は自動で消えます。

### カードの請求画面（LS-15）

- **カードの登録**：家計簿の上部「カードの請求」から開く画面で、カード名・末尾4桁（任意）・締め日・引き落とし（翌月/翌々月・日）を登録します。使わなくなったカードは使用停止（アーカイブ）にできます。請求があるカードは削除できません。
- **収支の入力**：支払方法を「クレジットカード」にすると、カードと引き落とし月を選べます。引き落とし月は購入日とカードの締め日から自動で入り、「○月○日に引き落とし・○月の支出として計上」と表示します。「カード未指定」のままなら今までどおり購入日で計上します。
- **カードの請求**：月ごとに、その月に引き落とされる請求をカード別に表示します（記録した利用の合計・件数・利用の一覧）。カード会社の確定額を入れると差額を表示し、「支払済み」にできます。どちらも収支・予算には加算しません。引き落とし日は月の中で変更できます。
- **家計簿・ホーム・カレンダー**：家計簿のカード利用に「カード名・○月○日引き落とし」を表示し、月の合計は引き落とし月で数えます。ホームに「今月のカード引き落とし」を表示します。カレンダーの日ごとの金額は購入日のままで、引き落とし日には 💳 の印と請求額を別に表示します（日の合計には足しません）。

**既存DBの更新**：マイグレーション0006で `credit_cards`・`card_statements`・`card_statement_items` を追加します。既存の取引・集計は変わりません。0006を戻すと**カードと請求の記録がすべて削除**されます（取引は残り、購入日の計上に戻ります）。

### 定期支払い・定期収入API（LS-16）

設計は [docs/LifeSync_recurring_design.md](docs/LifeSync_recurring_design.md)。家賃・サブスク・仕送りなど毎月決まった日の支出・収入を登録すると、**支払日（日本時間）が来たら自動で家計簿に1件記録**します。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET / POST | `/api/v1/recurring-templates` | 200 一覧 / 201 登録（支払日が来ている月はその場で記録） |
| GET / PATCH / DELETE | `/api/v1/recurring-templates/{id}` | 200 / 200 / 204（記録・スキップした月があれば409。停止を使う） |
| POST | `/api/v1/recurring-templates/{id}/skip` | 201 先の月をスキップ（`{month}`） |
| GET | `/api/v1/recurring/month?month=YYYY-MM` | 200 その月の定期ごとの状態（`recorded` / `skipped` / `planned`） |
| POST | `/api/v1/recurring-occurrences/{id}/cancel` | 200 記録を取り消し（**取引も削除**）、その月はスキップ |
| POST | `/api/v1/recurring-occurrences/{id}/record` | 200 スキップした月を記録（支払日前なら予定に戻す） |

- **自動記録のタイミング**：`uv run --locked python -m app` で起動したサーバーが、起動時と10分ごとに記録します（定期の登録・変更時はその場で）。PCを止めていた間の月は次の起動時にまとめて記録します。
- **記録の内容**：取引日は支払日（31日などその月にない日は月末）、金額・カテゴリ・支払方法は定期の値、メモは定期のメモ（なければ名前）。カード払いはカード付きの支出1件になり、LS-15のとおり引き落とし月に計上します。金額が違った月は家計簿で取引を直してください（定期の変更は、まだ記録していない月だけに効きます）。
- **取消・スキップ**：取り消すと取引は削除され、その月はスキップとして残り、自動で作り直しません。家計簿で記録の取引を削除した場合も同じです。開始日は1年前まで遡れます（その間の月をまとめて記録）。停止は終了日、再開は開始日を新しくして終了日を外します。
- **集計**：これからの予定（`planned`）は保存せず、収支・予算・カテゴリ集計に入りません。取引の応答には `recurring`（定期名・月）が付きます。

### 定期の画面（LS-16）

- **定期の登録**：家計簿の上部「定期」から開く「定期の支払い・収入」で、名前・支出/収入・金額・カテゴリ・支払方法（カード払いならカード）・毎月の日（31＝月末）・開始日・終了日（任意）・メモを登録します。停止すると以後の月は記録されず、再開するとその日から記録を再開します（止めていた間の月は記録しません）。
- **月ごとの状態**：月を切り替えて、定期ごとに「記録済み」「これから」「スキップ」を表示します。記録済みは「記録を取り消す」（家計簿の取引も削除。日付・金額・カテゴリを確認してから実行）、これからは「今月は払わない」、スキップは「記録する」ができます。「これから」の合計は収支・予算に含みません。
- **ホーム・カレンダー・家計簿**：ホームに「今月の定期」を表示します。カレンダーはこれからの支払日に点線の「定」の印（日の合計には足しません）。家計簿の取引には「定期：名前」を表示し、削除するときはその月がスキップになる旨を表示します。

**既存DBの更新**：マイグレーション0007で `recurring_templates`・`recurring_occurrences` を追加します。既存データは変わりません。0007を戻すと定期と記録の対応がすべて削除されます（記録済みの取引は家計簿に残ります）。

### 時間割（授業の固定予定）

設計は [docs/LifeSync_timetable_design.md](docs/LifeSync_timetable_design.md)。カレンダーの「時間割の設定」（`/timetable`）で、4月〜翌年3月の年度ごとに授業期間（前期・後期など）・時限の時刻・休み（長期休暇・行事など）と、曜日×時限の表に授業を入れると、授業期間中の毎週（休みの日を除く）カレンダーに「授業」として表示します。1回ごとの授業は保存せず表示時に計算するため、設定を直すとすべての週に反映されます。お金の集計には入りません。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET / POST | `/api/v1/timetables` | 200 一覧 / 201 登録（1年度に1つ。同じ年度は409） |
| GET / PUT / DELETE | `/api/v1/timetables/{id}` | 200 / 200（`expected_version` で全体を置き換え） / 204 |
| GET | `/api/v1/timetable-sessions?from=&to=` | 200 期間内の授業（`to` は含まない、最大93日）と重なる休み |

**既存DBの更新**：マイグレーション0008で `timetables`・`timetable_periods`・`timetable_terms`・`timetable_breaks`・`timetable_classes` を追加します（新規テーブルのみ。戻すと時間割がすべて消えます）。

#### 出席率（出席・遅刻・欠席・公欠）

カレンダーで日付を選ぶと、その日（今日まで）の授業に「出席・遅刻・欠席・公欠」のボタンが出ます。押すと記録され、授業が青・黄・赤・ピンクで表示されます（もう一度押すと取り消し）。「出席率」（`/attendance`）で、年度の4月1日から今日までの全体と授業ごとの出席率（（記録した回数−欠席扱い）÷記録した回数。欠席扱い＝欠席＋遅刻3回で1回、授業ごとに数えて端数切り捨て。公欠と未記録は記録した回数に含めない）、回数、各回の色を確認できます。

| Method | パス | 正常応答 |
| --- | --- | --- |
| GET | `/api/v1/timetables/{id}/attendance` | 200 全体と授業ごとの回数・各回（今日まで） |
| PUT | `/api/v1/timetables/{id}/attendance` | 200（本文 `{date, first_period, status}`、同じ回は上書き。未来・授業のない回は422） |
| DELETE | `/api/v1/timetables/{id}/attendance?date=&first_period=` | 204（未記録に戻す） |

**既存DBの更新**：マイグレーション0010で `timetable_attendance` を追加し、0011で公欠（`excused`）を加えます（既存の記録は変わりません。公欠の記録があると0011より前へは戻せません）。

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
最小描画・変換関数・実画面のテストで日本時間と終日予定の排他的終了を検証します。PlaywrightではUTC/米国時間のブラウザでも時刻付き予定のフォーム登録・表示を検査します。

実ブラウザの起動確認（backend/frontendのサーバーを停止してから実行）：

```sh
cd frontend
npx playwright install chromium
npm run test:e2e
```

Linuxで共有ライブラリが不足する場合は `npx playwright install --with-deps chromium` を実行します（OSパッケージ導入に管理者権限が必要）。
Playwrightがテスト専用APIとViteをループバックに起動し、Chromiumで画面表示・health・予定CRUD・支出保持のAPI結合まで検証して終了します。一時DBの作成・破棄はテスト専用プロセス内で完結し、開発DBは変更しません。
`npm run preview` はビルド済み静的ファイルの確認用で、API proxyはありません。API接続確認には `npm run dev` を使います。

GitHub ActionsはPRとmainへのpushで同じ静的検査、空でないAPI/UIテスト、ビルド、ブラウザ起動テストを実行します。
実行結果と未検証事項は [検証記録](docs/verification.md)、仕様との差分は [設計判断](docs/decisions.md) に残します。

## 既知の制限

- 開発用のlocalモードは認証がなく、PCのループバック（127.0.0.1）からのみ利用できます。スマホ実機からは、LS-14のremoteモード（Tailscale＋ログイン）で利用します。一般公開（Tailscale外からのアクセス・複数ユーザー）は行っていません。公開モード（LS-17）はPC内の試用でのみ起動でき、公開先・メール送信サービス・IP単位のレート制限・退会・監視はLS-18で扱います。
- スマホはブラウザのエミュレーション（Chromium/WebKit）で表示を確認済みで、実機・実Safari・スクリーンリーダーでは未確認です。
- 繰り返し予定（定期の支払い・収入を除く）・通知、Google同期、返金・分割・外貨の専用対応はありません。
- カードの引き落とし日は土日祝で自動補正しません（請求ごとに手動で変更）。定期の自動記録はアプリが動いている間だけ行い、止めていた月は次の起動時にまとめて記録します。
- 時間割は祝日を自動で休みにしません。休講・隔週の授業・前年度からのコピーには対応していません（[時間割 設計書](docs/LifeSync_timetable_design.md) 5章）。
- 取引の削除は元に戻せません（バックアップからの復元のみ）。バックアップの自動実行・別ディスクへの転送は利用者が設定します。
- 性能はローカル基準端末で収支1万件・予定2千件のp95が約41ms以下（[計測記録](docs/benchmarks/LS-12-local.json)）。PostgreSQLや公開環境では未計測です。
- 検証の詳細と未検証事項は [検証記録](docs/verification.md) を参照してください。

## 開発の進め方

作業ブランチ（例：`feat/LS-02-development-setup`）を使い、原則1 Issueを1 PRで進めます。変更内容、実施した検証、未完了事項をPRに記録します。最初のMVPでは公開・デプロイを行いません。

仕様の変更・判断は `docs/decisions.md` に記録します。
