# LS-02 検証記録

実施日：2026-11-13（Asia/Tokyo）。対象：[Issue #2](https://github.com/New119/LifeSync/issues/2)。

## 環境

- Ubuntu 24.04.3 LTS（WSL）、Python 3.12.3、uv 0.13.8。
- Node.js 22.23.5、npm 10.9.9、Chromium 158.0.8127.18（Playwright 1.65.0）。
- 初期環境にLinux版Node/uvがなかったため、公式バイナリを `/tmp` に導入して検証。Windows版npmは使用しなかった。

## 実行結果

| 検査 | コマンド（各ディレクトリから） | 結果 |
| --- | --- | --- |
| Pythonロック再現 | `uv sync --locked --offline` | 成功。ロックを変更せず導入 |
| Python lint | `uv run ruff check .` | 成功 |
| Python整形 | `uv run ruff format --check .` | 成功、4ファイル |
| Python型検査 | `uv run mypy` | 成功、3ソース |
| API | `uv run pytest -q` | 5件成功 |
| npmロック再現 | `npm ci --offline` | 成功 |
| JS/TS lint | `npm run lint` | 成功、警告0件 |
| TypeScript strict | `npm run typecheck` | 成功 |
| UI/API/カレンダー | `TZ=UTC npm test` | 3ファイル・5件成功 |
| OS時間非依存 | `TZ=America/Los_Angeles npm test` | 同じ5件成功 |
| Viteビルド | `npm run build` | 成功 |
| 依存整合 | `npm ls --all` | 成功、peer dependencyエラーなし |
| npm監査 | `npm audit` | 開発依存を含め検出0件（確認時点） |
| 実サーバー起動・ブラウザ | `npm run test:e2e` | Chromiumで1件成功 |
| 差分検査 | `git diff --check` | 成功 |

APIの5件はhealthの200/JSON、OpenAPIの契約、許可外Host拒否、許可外Origin拒否、Vite Origin許可。UIの5件は接続成功・通信失敗の表示、非成功HTTP応答・不正JSONの拒否、日本時間の月境界と終日予定の排他的終了日を検査する。

Playwrightは実際のAPIを `127.0.0.1:8000`、Viteを `127.0.0.1:5173` に起動。Reactの見出しと「API接続：正常」の表示、proxy経由の200/JSON応答、ブラウザ実行時エラー0件を検証し、終了時に両サーバーを停止した。

## 検証環境での制約・警告

- サンドボックス内ではTestClientが停止したため、許可された制約外のコマンドでpytestを実行し、5件の成功を確認した。
- Chromiumの初回起動は共有ライブラリ不足で失敗。OSパッケージ導入にはsudoのパスワードが必要だったため、Ubuntu公式の `libnspr4` / `libnss3` / `libasound2t64` を `/tmp` へ展開し、`LD_LIBRARY_PATH` から参照して再実行した。システム設定・リポジトリの起動設定は変更していない。CIは `playwright install --with-deps chromium` で準備する。
- pytestにはStarletteのHTTPX互換に関する非推奨警告が1件ある。テストは成功しているが、将来のStarlette更新時にTestClientのHTTPX2対応を見直す。
- npmにはjsdomの推移依存 `whatwg-encoding` の非推奨通知がある。監査では検出0件。

## 対象外・未検証

DB・マイグレーション、業務機能、業務E2E、指定4幅の全画面検証、性能、バックアップ・復元、Safari/WebKit、スマホ実機は対応する後続Issueの範囲で未実施。Windows PowerShell上の手順も未実行。これらをMVP完成・実機利用可能と報告しない。

GitHub Actionsの実行結果はPRのChecksを参照。ローカル検証だけをCI成功とは扱わない。

初回CIでは、Python用の既存 `.gitignore` の `lib/` が `frontend/src/lib/api.ts` を除外しており、TypeScriptが失敗した。フロントのソースディレクトリを除外対象から外してAPIクライアントを追跡し、追跡ファイルだけの再現検査を追加して修正した。

## LS-03 検証記録（2026-11-13、Asia/Tokyo）

対象：Issue #3。クリーンなmain `9d51e149` を起点に `feat/LS-03-database-setup` で実施。CLIのfetchは認証未設定で失敗したため、接続済みGitHubから最新mainを取得・照合し、一致を確認して開始した。Python・Node・依存ロックはLS-02と同じ。

| 検査 | 実行結果 |
| --- | --- |
| `uv run ruff check .` / `ruff format --check .` | 成功 |
| `uv run mypy` | 8ソース成功 |
| `uv run pytest -q` | 38件成功（新規DB検証33件＋既存health5件）、約2秒 |
| `alembic upgrade head` / `current` / `history` | 独立した `/tmp/lifesync-ls03-cli.db` に適用成功、`0001 (head)` |
| `python -m app.db.seed` を2回実行 | ユーザー1・カテゴリ10、予定/取引/予算0をSQLで確認 |
| `alembic check` | `No new upgrade operations detected.` |
| フロント lint / typecheck / Vitest / build | 成功、既存5件のテスト成功 |
| `git diff --check` | 成功 |

pytestは全て `tmp_path` の独立DBへAlembicを適用して実行。5テーブルの列・NULL・主キー・UNIQUE・FK・複合FK・インデックスとモデル差分なし、空DB2個のスキーマ一致、upgrade再実行、空テストDBのdowngrade→upgradeを検証した。

初期化の再実行・既存値保持・途中失敗時の全体ロールバック、接続2本と接続し直した後のFK有効・busy_timeout、別所有者のカテゴリ/予定への紐付け拒否、参照中の予定/カテゴリ/ユーザーの削除拒否を確認した。

JST月初→UTCの前月末15時の往復とSQLite内のnaive保存、監査日時のUTC復元、オフセットなし拒否、終日予定の排他的終了、混在/逆転/NULL期間拒否、金額の負数/0/小数/上限超過、0円予算・月初以外・同月重複、カテゴリ種別・空名・文字数・順序、取引種別・支払方法・収入の予定紐付け制約を検証した。設定の作業ディレクトリ非依存・UUID検証も成功。

発見と対処：Alembicの自動生成では独自UTC型への未定義参照とSQLite専用月初判定が生成された。履歴をアプリから独立した物理型・方言対応のextract式へ修正し、今後のUTC型生成用render hookも追加した。PostgreSQL向けオフラインSQLで `TIMESTAMP WITH TIME ZONE` / `EXTRACT` を確認。実PostgreSQL接続は未実施。

既存のStarlette/HTTPX非推奨警告1件は継続している。テスト失敗はない。開発DB・実データへの操作は行っていない。DB・秘密情報はGitへ追加せず、依存の追加・更新もなし。ブラウザE2EはPRのCIで実行し、結果はChecksを参照する。Windows実機・PostgreSQL実DB・性能・バックアップ/復元・業務APIは今回未実施。

## LS-04 検証記録（2026-11-13、Asia/Tokyo）

Issue #4。開始時のmainと作業ツリーはクリーン、GitHub連携で最新main `7c4231a` とLS-03のPR #22のマージ完了を確認した。専用ブランチは `feat/LS-04-api-foundation`。

| 検査 | 実際の結果 |
| --- | --- |
| Ruff check / format --check | 成功、19ファイル整形済み |
| mypy | 14ソース成功 |
| pytest -q | 91件成功（新規53件＋既存38件）、約6秒 |
| フロント lint / typecheck / npm test / build | 成功、既存UI5件成功 |
| Playwright Chromium | 実サーバーでReact描画・Vite proxyのhealth接続、1件成功 |

一時SQLiteへAlembicを適用し、2ユーザーと各ユーザーのカテゴリ/予定を作成。meの返却4項目、ID未設定・不在・不正UUID・未初期化DB・不正URLで安全な503、healthの設定/DB非依存、ヘッダー偽装でユーザーが切り替わらないことを確認した。アプリ終了時のEngine破棄も検証した。

所有者ヘルパーを使うテスト専用ルートで、所有者自身の取得、他所有者/不存在の同じ404本文、一覧の分離、current_user overrideによる2ユーザーの切替を確認。本番アプリにテストルートがないことも確認した。

user_id・created_at・updated_at・version・未知項目の拒否、文字列/真偽値/小数等の型違反、値域、壊れたJSON、query検証をHTTPで検査。400/403/404/409/422/500/503と405/415の共通JSON、UUIDのrequest_idとヘッダーの一致、クライアントrequest_idを無視する動作を確認した。

不正Host・未許可/null/異なるポートのOrigin・重複Host/Origin、非ループバック/接続元なし、転送ヘッダー偽装、POST/PUT/PATCH/DELETEの非JSONを拒否。許可されたVite Origin/HostとJSON charset指定は成功。CORSワイルドカードは追加していない。

実際のDB一意制約違反は409、未初期化DBは503、RuntimeErrorと応答モデル不整合は500となり、SQL・例外詳細・入力値が本文へ漏れないことを検査。共通ログも秘密値を含まずrequest_idで対応付けできた。例外前flushはrollbackされ、後続リクエストのSessionも正常だった。OpenAPIのme/共通エラー契約を確認し、フロント型を追加した。

発見と対処：既存のHostミドルウェアはプレーンテキスト拒否になるため共通ASGI境界に置換。未知クエリを無視しないme用モデルを導入。接続元欠落時も安全に403とするよう修正。既存healthテストは合成接続元testclientから127.0.0.1指定へ変更した。

既存のStarlette/HTTPX非推奨警告1件は継続。ローカルのpytest/E2Eは前回同様サンドボックス制約外で実行し、Chromium共有ライブラリは/tmpの検証用パスを使用した。開発DB・実データへアクセスせず、スキーマ・ロック更新なし。Windows実機・認証・実機スマホ・公開環境・業務CRUDは今回未検証/対象外。CI結果はPRのChecksを参照する。

## LS-05 検証記録（2026-11-13、Asia/Tokyo）

Issue #5。開始時main `8f8d328` とGitHubの最新mainの一致・LS-04完了・クリーンな作業ツリーを確認。専用ブランチ `feat/LS-05-events-api` で実施。既存のスキーマ・依存ロック・起動先は変更していない。

| 実行した検査 | 結果 |
| --- | --- |
| `uv run ruff check .` / `ruff format --check .` | 成功、23ファイル整形済み |
| `uv run mypy` | 17ソース成功 |
| `uv run pytest -q` | 159件成功（新規68件＋既存91件） |
| 最終DELETEヘッダー/OpenAPI検証追加後の `pytest tests/test_events.py -q` | 68件成功 |
| `TZ=America/Los_Angeles uv run pytest tests/test_events.py -q` | 68件成功 |
| フロント lint / typecheck / Vitest / build | 成功、既存5件成功 |
| Playwright Chromium起動テスト | 1件成功。ReactとVite proxy経由の実health通信を確認 |
| `git diff --check` | 成功 |

全API検証はtmp_pathにAlembic適用した独立SQLiteを使用し、2ユーザーを初期化した。時刻付き/終日作成、trim・文字数上限・Boolean/日時/日付の厳密検証、未知項目/管理列拒否、自己取得と他所有者/不存在の同じ404を検査した。

JST 11/1 00:00→UTC 10/31 15:00のJSON/生DB往復、前日から継続する予定、検索開始ちょうど終了・検索終了ちょうど開始の除外、終日の排他的終了・複数日、最大93日と超過拒否、ページ50件＋3件と全体total=53、ページ外offset、UTC表現限界を検証した。米国時間でも同じ結果である。

PATCHは指定項目のみ更新、未指定保持、version+1、監査日時・作成日時、古いversionの409、期間不整合時のデータ/version/updated_at不変、双方向の種別変更と期間4列必須を確認した。2つの独立アプリ/Engine/Sessionで認可後にBarrier同期し同時PATCHを実行、200が1件・409が1件、保存タイトルは勝者の値・version=2のままであることを確認した。

詳細集計は10月/12月の固定支出1200円＋800円を11月の予定へ紐付け、全期間2000円/2件となることを確認。削除前の古いversionは409かつ紐付け保持、正常削除は204/空本文。全取引3件のID/金額/取引日を保持し、対象2件だけ紐付け解除・version+1・updated_at増加、他所有者1件は変更なしを確認した。

削除直前にABORTするSQLiteトリガーをテストDBへ作成して途中失敗を注入。解除後の削除が失敗しても予定version/updated_at、取引event_id/version、支出合計がすべて戻ることを確認した。収支APIは未実装のため、LS-06完成後のAPI横断テストは未実施である。

OpenAPIの5操作・UUIDパス・必須from/to・limit上限・出力項目・PATCHの非nullable項目・DELETEの必須Content-Typeと204本文なしを検査。フロントAPI型を追加し、業務画面は追加していない。Host/Origin/JSON/所有者・共通エラーの既存検査も全件成功。

実装上の対処：SQLiteの認可読取スナップショットを業務書込みへ持ち越さず、Userをdetachして読取を終了し、最初の条件付きUPDATEから書込トランザクションを開始する構成にした。並行処理検査でロック昇格による503にならず200/409になることを実証した。PATCHの「省略可だがnull不可」もOpenAPIと実処理で一致させた。

既存HTTPX非推奨警告1件は継続。ローカルpytest/E2Eは前回同様サンドボックス制約外、ブラウザライブラリは/tmpの検証用パスを使用。DB・秘密情報・実データ・生成物は追跡しない。CIでは既存検査に米国時間の予定APIテストを追加。実PostgreSQL・Windows実機・カレンダーUI・性能・収支CRUDとの結合は今回未実施。CI結果はPRのChecksを参照する。

最終点検で極端に大きいexpected_version/offsetがSQLiteへのバインド時に500となることを3件の失敗テストで再現した。versionは増分の余地を残す64bit整数、offsetはSQLiteの64bit整数範囲に入力制限し、安全な422と既存データ不変を検証対象へ追加した。

## LS-06 検証記録（2026-11-13、Asia/Tokyo）

Issue #6。作業ツリーに未コミット変更はなく、GitHub連携で最新main `b6403c9` とLS-05マージを確認。ローカル作業内容とのtree一致・署名付きコミットのSHAを検証してmainを同期し、`feat/LS-06-transactions-api` を作成した。スキーマ・依存ロック・公開境界に変更なし。

| 実際に実行した検査 | 結果 |
| --- | --- |
| Ruff check / format --check | 成功、29ファイル整形済み |
| mypy | 22ソース成功 |
| `uv run pytest -q` | 232件成功（新規73件＋既存159件）、約22秒 |
| `TZ=America/Los_Angeles uv run pytest tests/test_events.py tests/test_transactions.py -q` | 141件成功 |
| フロントlint / typecheck / Vitest / build | 成功、既存5件成功 |
| Playwright Chromium | 1件成功、実React/Vite proxy/FastAPI起動・health通信を確認 |
| `git diff --check` | 成功 |

全DB検証はtmp_pathにAlembicで作った独立SQLiteで実施し、実データ・開発DBは使用しない。新規73件は収支の作成/詳細/検索/更新/削除と予定API連携をHTTPで検証する。時計はUTC 2026-11-12 15:00（JST 11/13）に固定し、JST午前0時の直前/直後では11/13取引の拒否/許可が切り替わることも確認した。米国時間でも取引日・検索結果は同じだった。

金額1〜999,999,999の整数保存、0/負数/小数（1.0含む）/bool/数値文字列/null/巨大整数拒否を作成とPATCHで検査。上限額2件の支出合計1,999,999,998もintで、ページ1件でも全件合計を返した。日付・支払方法・メモ500文字・未知/管理項目・不正UUIDを検査した。

2ユーザーで取引の全CRUD、関連カテゴリ/予定と検索条件の他所有者/不存在の同じ404、kind不一致422、income紐付け422、kind/category/event_idの最終状態を検証した。不正なPATCHは金額・メモ・紐付け・version・updated_atを含め変更が残らず、正しいカテゴリ/日付/金額/方法の同時変更は成功した。

一覧ではmonth/kind/category/event/unlinked、month省略規則、矛盾条件422、offset上限を検証。月内54件のページ50件＋4件でもtotal=54・収入100,000円/支出1,320円で同値。他月を含む予定別53件/820円、空月0件/0円、取引日→作成日時→idの降順も確認した。他所有者の金額・件数は全て除外される。

予定APIとの統合：

- A：予定作成→支出登録→紐付け→別支出追加で合計1,200→2,000円、件数1→2。
- B：予定A→Bへの付け替えと明示解除で双方の合計が更新され、解除後は対象支出が集計されない。
- C：予定削除後も支出2件を保持し、event_id=null、version+1、updated_at更新、金額・取引日は不変。削除前のversionで取引を編集すると409。
- D：カード購入の支出を繰り返し紐付けしてもレコードは1件。予定の全期間1,200円と購入月の一覧合計1,200円が一致。取引削除後も予定は存在し、詳細の合計・件数だけが減少。

2つの独立アプリ/Engine/Sessionの認可直後をBarrierで同期して同時PATCHし、200/409各1件・勝者の金額・version=2を確認した。登録vs予定削除は201または404/削除204、紐付けPATCHvs予定削除は200または404/削除204で、不正FKや紐付け残りなし。紐付け成功後に予定が消えれば取引version=3、削除が先なら不正PATCHの増分はrollbackされversion=1となった。

第二UPDATEでABORTするDBトリガーを一時DBに設定し、先行するversion確保も含め金額・監査情報が全てrollbackされることを確認。409/422/404は共通JSONでSQLを返さず、既存Host/Origin/JSON境界・予定競合/解除検査も全件成功。OpenAPIの5操作・金額integer上限・PATCHのnull規則・DELETEのContent-Type/204・一覧出力項目を確認し、TypeScript型を追加した。

実装上の対処：関連データを先にSELECTするとSQLite読取スナップショットから書込みへの昇格競合が起こり得るため、登録は関連条件付きINSERT SELECTから開始した。既存の条件付き更新と型制約を小さな共通処理へ抽出し、予定APIの159件を維持した。月末9999-12の検索でも日付オーバーフローしないことを確認した。

既存のStarlette/HTTPX非推奨警告1件は継続。ローカルpytest/E2Eは従来同様サンドボックス制約外、Chromium共有ライブラリは/tmpの検証用パスを参照。DB・秘密情報・実データ・生成物は追跡しない。CIの別タイムゾーン検査にも収支APIを追加。Windows実機・実PostgreSQL・業務画面・性能・復旧は今回未実施。CI結果はPRのChecksを参照する。

## LS-07 検証記録（2026-11-13、Asia/Tokyo）

Issue #7。開始時の作業ツリーはクリーン。GitHubの最新main `57d4b1f` とLS-06マージ、[mainのCI成功](https://github.com/New119/LifeSync/actions/runs/43366853279)を確認し、main同期後に `feat/LS-07-budgets-monthly-summary` を作成した。DB構造・依存版・認証・公開境界は変更していない。

| 実際に実行した検査 | 結果 |
| --- | --- |
| `uv run ruff check .` / `ruff format --check .` | 成功、37ファイル整形済み |
| `uv run mypy` | 29ソース成功 |
| `uv run pytest -q` | 283件成功（新規51件＋既存232件） |
| `TZ=America/Los_Angeles uv run pytest tests/test_events.py tests/test_transactions.py tests/test_budgets_summary.py -q` | 192件成功 |
| 最終の空月・セキュリティ検査追加後の `TZ=America/Los_Angeles uv run pytest tests/test_budgets_summary.py -q` | 51件成功 |
| フロントlint / typecheck / Vitest / build | 成功、既存5件成功 |
| Playwright Chromium | 1件成功。FastAPI/Reactを127.0.0.1に起動しVite proxy経由のhealth通信を確認 |
| `git diff --check` | 成功 |

全DB検証はtmp_pathへAlembic適用した独立SQLiteと2ユーザーを使用し、開発DB・実データは使用/変更/削除していない。予算未設定GETの200/nullと0円の予算オブジェクト、整数0/1/30000/999999999、version増加・UTC監査時刻、削除204/空本文→未設定、取引保持をHTTPで確認。負数・小数（1.0含む）・bool・数値文字列・null・巨大整数・未知入力/管理列・不正月は共通422となり既存データ不変だった。更新対象なし404、重複作成と古い更新/削除versionは409、翌月への繰越なしも確認した。

収入100000円、支出1200円＋800円では収支98000円。予算未設定は予算/残額/率がnull、0円は残額-2000円/率null、30000円は残額28000円/率2000÷30000となった。追加支出35000円では支出37000円/残額-7000円/率1超。空月は収支0/カテゴリ空配列、上限金額2件の支出合計1999999998円も整数で保持した。

カテゴリは食費2件の合算、支出額降順・sort_order昇順・同値id昇順、収入/未使用カテゴリの除外、カテゴリ合計=expense_yenを検証。他ユーザーの大きな支出・予算は混入せず、同じ月の予算を各ユーザーが独立して作成/削除できた。偽user_idは422で拒否され、他所有者の予算は未設定と同じGET/null、更新/削除404だった。

11月の前月末/月初/月末/翌月初、12月→翌年、2024年2月29日、9999年12月31日を検証。取引日のDate半開区間だけが対象で、監査日時・予定日には依存しない。米国タイムゾーンでも同じ結果となった。予定紐付け支出は月次で1回のみ計上し、取引日と金額のPATCHで対象月が移動、予定詳細の全期間合計は保持、予定削除でも月次金額は不変、取引削除後は0となった。

並行テストは独立した2つのアプリ/Engine/Sessionを認可直後のBarrierで同期した。同時作成は201/409各1件・DB1行/version1、同じversionの同時更新は200/409各1件・勝者の金額/version2だった。SQLiteのAFTER UPDATEトリガーで途中ABORT、Sessionのbefore_commitで想定外失敗も注入し、金額/version/監査時刻を含むrollbackと他月不変、安全な409/500を確認した。

読取一貫性はテスト用一時DBだけWALにし、月次SUM後・カテゴリSUM前に別接続の支出更新1200→5000円、予算30000→1000円、追加支出700円をAPIでコミットさせた。実sqlite3接続がautocommit=False/in_transactionであることを検査し、進行中応答は支出2000円/予算30000円/残額28000円/旧カテゴリで統一。次の応答は支出6500円/予算1000円/残額-5500円/率6.5で統一された。同じSessionという前提だけではなく、実DBのコミットを跨ぐスナップショットを検証している。通常のWALなし設定は維持する。

新APIでも不正Host400/Origin403/非JSON変更415、許可Vite Origin成功、SQL・例外秘密値の非露出とrequest_idを確認。OpenAPIの4操作、201/200、DELETEの204/必須JSONヘッダー、金額範囲・必須expected_version・月次出力項目を検査し、フロントの予算/月次型を追加した。CIの米国時間検査にもLS-07を追加した。

発見と対処：日付上限9999-12で翌月初を生成しない共通処理を既存取引検索と共有した。2026/11も422にするため予算パスを共通Monthで検証する構成にした。整形チェックで検出された長行・import・assertの整形は修正した。

既存Starlette/HTTPX非推奨警告1件に加え、独立アプリを並列初回起動する一部実行でPydanticのaliasメタデータ警告1件が出た（API結果/競合検査は成功）。依存更新は範囲外のため行わない。ローカルpytest/E2Eは従来どおりサンドボックス制約外、Chromium共有ライブラリは/tmpを使用。実PostgreSQL・Windows実機・業務画面・性能/復旧は今回未実施。CI結果はPRのChecksを参照する。

## LS-08 検証記録（2026-11-14、Asia/Tokyo）

Issue #8（依存LS-02は完了済み）。開始時の `feat/LS-07-budgets-monthly-summary` は未コミット変更なし。Git HTTPSの認証が使えなかったためGitHub連携で最新main `ae68987`（LS-07マージ済み）を取得し、既存treeとの一致・署名付きコミットのSHA一致を検証してmainを同期。指定の `feat/LS-08-frontend-layout` で実装した。

| 実際に実行した検査 | 結果 |
| --- | --- |
| `npm run lint` / `npm run typecheck` | 成功、警告なし |
| `npm test` | 50件成功（既存のAPI・FullCalendar最小描画検査を含む） |
| `TZ=America/Los_Angeles npm test` | 同じ50件成功 |
| `npm run build` | 成功 |
| `npm run test:e2e`（Chromium 158.0.8127.18） | 13件成功 |
| `npx playwright test --browser=webkit`（WebKit 27.2） | 13件成功（後述のWSL用一時環境を使用） |
| 履歴復元E2Eの5回繰り返し | 5件成功 |
| `uv run ruff check .` / `uv run ruff format --check .` | 成功、37ファイル整形済み |
| `uv run mypy` | 29ソース成功 |
| `uv run pytest` | 283件成功、既存Starlette/HTTPX非推奨警告1件 |
| `npm ls react-router react react-dom --depth=1` / `npm audit --omit=optional` | 依存整合、脆弱性検出0件 |
| `git diff --check` / Git対象ファイル点検 | 成功、秘密情報・DB・実データ・生成物の追加なし |

Vitest/RTLで4ルート・404・ナビの相互遷移とaria-current、遷移後の見出しフォーカス、末尾スラッシュの文書タイトル、タブレット開閉、health成功/失敗・遷移時の再取得なしを検証。日付/月/view/typeの読取り・変更・履歴復元、未知キー保持、全種別への解除、不正入力、うるう日・年上限下限、JST午前0時を確認した。

DialogはReact StrictModeで開閉、ARIA、初期フォーカス、Tab/Shift+Tab循環、Escape、閉じた後の操作要素への復帰、bodyスクロール固定/復元、未変更時の即時終了、未保存時の確認/取消/破棄、入力とフォーカスの保持、ラベル/説明/入力エラーの関連を検証した。jsdomにないshowModal/closeはテストだけのshimで補い、実ブラウザでは本来のtop layer・背景inertを使用した。

Chromium/WebKitそれぞれ幅320/360/375/390/768/1024/1440pxで、4画面と404に不要な横スクロールがなく、44px以上のナビを操作できることを確認。PCサイドバー224px、スマホ全画面Dialog、最下部までスクロールしたフッターが固定ナビに隠れないこと、SPA遷移で同一documentを維持することを検査した。375/768/1440pxでキーボードだけの本文スキップ→画面移動→Dialog、Tab循環・Escape・フォーカス復帰・背景フォーカス禁止を確認。URLの再読込と実際のブラウザ戻る/進むも検証した。

各幅のhome.png/dialog.pngをPlaywrightのGit対象外test-resultsへ保存。PC1440px・スマホ375pxのホームとスマホDialogを目視し、余白・改行・主要色・ナビ表示・全画面表示を確認した。モバイルのfullPage画像では撮影時のviewport下端に固定ナビが写るため、下部の到達可否は画像だけでなくスクロール後の座標でも検査した。

発見と対処：最終E2Eで、月のURL更新直後に種別を変えるとRouterの遷移描画前の古いクエリが上書きする競合を再現。全操作をUrlStateProviderに集め、共有の直近クエリへ変更をマージする構成へ修正した。同じイベント内の連続更新をRTLの回帰検査に追加し、履歴復元E2Eも5回繰り返した。初期のテストではjsdom未実装APIとRTLの不要なexactオプションも検出・修正した。末尾スラッシュと文書タイトルの不一致も修正済み。

実行環境：WSL Ubuntu、Node 22.23.5/npm 10.9.9、uv 0.13.8/Python 3.12.3。Linux版Node/uvがPATHになかったため公式配布を/tmpへ導入。pytestの制限付き実行は停止したため終了し、通常のローカル実行環境で完走させた。E2Eも通常のローカル実行環境で実行し、両サーバーは127.0.0.1のみ。health以外の業務APIや開発DBを使っていない。

WSLに不足するブラウザ共有ライブラリ・日本語フォントは/tmpへ展開し、LD_LIBRARY_PATH/FONTCONFIG_FILEで参照。WebKitは/tmpのコピーの起動ラッパーでそのパスを引き継ぎ、標準のホスト検査で未使用の動画用依存などが検出されるためPLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1を指定した。ブラウザ本体は変更せず、実際のUI・ナビ・モーダルの検査は省略していない。リポジトリに環境固有設定を持ち込まず、通常環境はREADMEのinstall --with-depsで準備する。

未実施：実機iPhone/Android・実Safari・実際の仮想キーボード/ノッチでの確認、スクリーンリーダー実機検証、業務CRUD・集計のUI。これらを今回の検証済みとは扱わない。業務UIは後続Issueの範囲。認証・外部公開は実装しない。重大な既知のUI不具合はなし。PRはマージせずChatGPTレビュー待ちとする。CI結果はPRのChecksを参照する。

## LS-09 検証記録（2026-11-14、Asia/Tokyo）

Issue #9。依存Issue #5/#8は完了済み。開始時のmainは未コミット変更なし。GitHub連携で最新main `9771ca7`（LS-08マージ済み）とローカルHEADの一致を確認し、`feat/LS-09-calendar-ui` を作成した。Git HTTPS認証が利用できないため、GitHub反映にも連携APIを使い、treeとローカルHEADを照合する。

| 実際に実行した検査 | 結果 |
| --- | --- |
| `npm run lint` / `npm run typecheck` | 成功 |
| `npm test` / `TZ=UTC npm test` | 79件成功（既存50件を含む） |
| `TZ=America/Los_Angeles npm test` | 同じ79件成功 |
| `npm run build` | 成功。共通JS約367KB、カレンダー描画JS約262KB、500KB超chunk警告なし |
| `npm run test:e2e`（Chromium 158.0.8127.18） | 29件成功 |
| `npx playwright test --browser=webkit`（WebKit 27.2） | 29件成功 |
| `uv run ruff check .` / `uv run ruff format --check .` | 成功、37ファイル整形済み |
| `uv run mypy` | 29ソース成功 |
| `uv run pytest` | 283件成功、既存Starlette/HTTPX非推奨警告1件 |
| テスト用API起動スクリプトのRuff check / format | 成功（backendの同じ設定を指定して確認） |
| `git diff --check` / 追跡ファイル点検 | 成功。秘密情報・.env・DB・バックアップ・実データ・生成物の追加なし |

### 画面・URL・タイムゾーン

FullCalendar 6.1.22の公式v6資料を確認し、daygrid/timegrid/interaction/luxon3、ja、Asia/Tokyo、月曜始まりで実装。月・週・日、前後・今日・日付選択とURL同期、再読込、実ブラウザの戻る/進む、不正クエリ、年末から翌月、うるう日を検証した。スマホは週/日URLでも月表示とし、元のviewを保持する。

UTCとAmerica/Los_Angelesの明示的なブラウザ設定で、フォームから11/1 00:00 JSTの時刻付き予定をPOSTし、API値2026-10-31T15:00:00Zと11/1のセル表示を確認。10/31セルには出ない。終日11/22〜11/23は22日にだけ表示。11/1 00:00に終了する前日予定は、11/1開始のAPI検索と選択日一覧から除外された。月グリッドで表示されている10月末のセルを取得する場合には、そのセルの予定として取得することと区別している。

日付/時刻の関数・adapter検査でもOSのタイムゾーンを変え、うるう年・年越し・逆転期間・終日の包括終了入力と排他的API終了の往復・種別切替の4期間列・未変更日時をPATCHから除くことを確認した。API型はFullCalendarへ依存させていない。

### CRUD・通信・エラー

幅320/360/375/390/768/1024/1440pxそれぞれで、日付選択→終日作成→詳細→時刻付きへ編集→削除確認→削除→一覧更新を実APIで実行。201/200/204、UTC保存値とversion増加を検査した。PCの月/週/日、スマホの月＋選択日一覧、不要な横スクロールなし、入力とボタンの表示を確認。PC1440px/スマホ375pxの予定ありカレンダー・全画面フォームをスクリーンショットで目視した。

全ページ取得はVitestで205件/3ページ、実APIのE2Eで105件/2ページを検証。from/toが前後月の表示セルを含むこととoffset=100を確認した。空ページ・不正応答を不完全な成功として扱わない。遅い旧範囲の応答とAbort後のページ取得を検査した。

RTLで入力検証、件名/メモの制限、期間逆転の送信防止、ネットワーク失敗時の入力保持、POST自動再送なし、422の項目エラー、409時の入力保持・古いversion再送防止・最新値の明示確認を検査した。実APIのE2Eでは外部PATCHでversionを進めてから編集/削除を実行し、どちらも409になること、最新確認後の再編集/再削除が成功することを確認した。件名・メモのHTML/XSS文字列は実APIへ保存し、詳細で全文を文字として表示、img/scriptが生成・実行されないことを検証した。

実API結合（T-08/T-09、今回の31〜35）：予定へAPI経由で過去の別月支出1200円＋800円を登録し、詳細の「全期間」2000円/2件をUIで確認。予定をUIから削除後も各取引GETは200で、金額/取引日を保持、event_id=null、version+1となった。対象月のexpense_yenは削除前後で同額だった。フロントは取引削除APIを呼ばない。

### アクセシビリティ・発見と対処

共通Dialogのフォーカストラップ・Escape・未保存確認を維持し、保存中の閉じる禁止、起点DOM削除後の代替要素への復帰、VisualViewport変化を追加検査した。E2Eではキーボードだけの作成・詳細・編集・削除を完走し、終了後は予定追加へ戻る。既存の本文スキップ・4画面ナビ・案内Dialogのキーボード検査も維持する。

FullCalendar v6 React接続のflushSyncがeffect内の命令的移動と衝突したため、移動をrequestAnimationFrameへ予約して解消。非同期の表示変更を待つ検査へ更新した。終日から時刻付きへ切替時の初期時刻、同一commitで起点DOMが削除される際のフォーカス復帰も検出・修正した。

初回buildの大きなchunk警告を受け描画部分を遅延読込へ分割。WebKitの画面離脱時に動的import失敗を観測したため、現在の画面で読込が失敗しても共通ナビを残す境界を追加した。読込を意図的に遮断し、安全な案内→再読み込み→URL保持で復旧するE2Eを追加。意図的な遮断試験では開発コンソールにエラーが出るが、画面に内部例外は表示しない。

### 実行環境と未実施

WSL Ubuntu、Node 22.23.5/npm 10.9.9、uv 0.13.8/Python 3.12.3。前回同様/tmpのLinuxツール・ブラウザ共有ライブラリ・日本語フォントを使い、pytest/E2Eは通常のローカル実行環境で完走した。WebKitは/tmp版の起動ラッパーからライブラリを参照し、未使用の動画用依存等のホスト検査だけPLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1で省略。ブラウザ本体・UI検査は変更/省略していない。

全E2Eは起動ごとのTemporaryDirectory内に作ったSQLiteへAlembic適用・ダミーユーザー初期化後、既存のAPIを通してテスト用データを登録した。Settings dependencyの差替えはテスト専用プロセスのみ。.env・開発DB・個人データを読書きせず、両サーバーは127.0.0.1限定。スクリーンショットとログはtest-resultsまたは/tmpに保存しGitへ含めない。

未実施：実機iPhone/Android、実Safari、実際のノッチ・仮想キーボード、スクリーンリーダー実機検証、性能基準の大規模データ計測。VisualViewport検査やWebKitエミュレーションを実機確認済みとは扱わない。支出編集/紐付け・家計簿・予算・ホーム集計のUIは対応Issueの範囲。バックエンド・スキーマ・認証・外部公開は変更していない。PRはマージせずChatGPTレビュー待ちとする。CI結果はPRのChecksを参照する。

## LS-10 検証記録（2026-11-14、Asia/Tokyo）

Issue #10、依存Issue #6/#8/#9完了済み。開始時はmain・未コミット変更なし。GitHub連携で最新main `87d1d33`（LS-09マージ済み）との一致を確認し、`feat/LS-10-transactions-links` で作業。Git HTTPS認証が使えないためGitHub連携で変更を反映し、treeとHEADを照合する。

| 実際に実行した検査 | 結果 |
| --- | --- |
| `npm run lint` / `npm run typecheck` | 成功 |
| `TZ=UTC npm test` / `TZ=America/Los_Angeles npm test` | 各115件成功（既存79件を含む） |
| `npm run build` | 成功。共通JS約394KB、描画JS約262KB、500KB超chunk警告なし |
| `npm run test:e2e`（Chromium） | 43件成功（既存29件を含む） |
| `npx playwright test --browser=webkit --max-failures=1` | 43件成功 |
| `uv run ruff check .` / `uv run ruff format --check .` | 成功、40ファイル整形済み |
| `uv run mypy` | 31ソース成功 |
| `uv run pytest` | 293件成功、既存Starlette/HTTPX非推奨警告1件 |
| `git diff --check` / Git対象ファイル点検 | 成功。秘密情報・.env・DB・実データ・生成物の追加なし |

### カテゴリ・API境界

未実装だった読み取り専用categories APIを追加。独立した一時DBの2ユーザーで所有者分離、income/expense絞り込み、sort_order/id順、応答の4項目、未知user_id等の422、POST/PATCH/DELETE不許可、OpenAPI、既存Host/Origin拒否を検証した。既存Category/シードを利用し、モデル・DBスキーマ・マイグレーション・取引/予定API契約・認証・CORSに変更なし。

既存の取引・予定の所有者分離、他ユーザー予定への紐付け拒否、整数/未来日/カテゴリ制約、expected_version、削除時の取引保持、rollback、月次occurred_on計上を含むバックエンド回帰検査を実行した。カテゴリ名/UUIDをUIへ固定せず、テストデータだけにダミー値を利用している。

### CRUD・入力・検索

Vitest/RTLで整数円1〜999,999,999、0・負数・小数・指数表記・真偽値・上限超過の拒否、文字列から整数への変換、未来日・カテゴリ種別・収入への予定指定・メモ500文字制限を検査。支出から収入へ変更する際のカテゴリ再選択とevent_id=null、未変更の金額/日付をPATCHへ含めないこと、紐付けPATCHがexpected_version/event_idだけであることを確認した。

URLのtype→APIのkind変換、all省略、不正ID/offset・event_id/unlinked併用の安全処理を検査。遅い旧検索が後から完了しても新しい結果を上書きしないことを、Abort後も完了するPromiseで検証した。実APIのE2Eは55件を50件/5件に分け、全件5500円がページを変えても不変、条件変更でoffset解除、再読込・ブラウザ戻る/進むで検索状態を復元することを確認した。

POST201・PATCH200・DELETE204、削除前の不可逆確認、一覧と全件合計の再取得を実APIで検証。409は別API更新で実際にversionを進めて再現し、入力保持→最新確認→明示的な破棄→再編集を完走、削除競合も再取得して再確認した。422の項目へのaria-invalid/エラー関連、通信失敗時の入力保持、POST自動再送なし、同一タイミングでのsubmit2回でもPOST1回を検証。XSSメモをAPIに保存して編集欄で文字列として取得し、実行されないことと内部SQLエラーを表示しないことを確認した。

### 予定紐付けと金額の整合性

未来の2030年12月予定からの支出登録でも取引日初期値はJSTの今日。2017年8月の新規支出1200円と既存未紐付け800円を予定詳細から登録/紐付けし、全期間合計2000円/2件を確認。解除はPATCHでevent_id=nullとなり取引を保持、再紐付け後に予定を削除しても2取引・金額・月次合計を保持した。

家計簿から予定A→解除→A→予定Bへ付け替え、取引ID/件数/金額/カテゴリ/取引日と対象月の支出合計が不変、新旧両方の予定詳細GET、A合計0/B合計1200円を確認した。別の検査では支出→収入への明示的な変更と取引月移動を行い、旧月一覧の消滅・旧月支出0/新月収入1200円、元予定の紐付き件数0を確認した。

全期間一覧は2016年2月55件5500円＋3月1件999円を2030年12月予定に紐付け、月を指定しない一覧の50件/6件、全期間6499円/56件をUIで検証。ページ内合計で全期間合計を上書きしない。

### レスポンシブ・共通Dialog

320/360/375/390/768/1024/1440pxで収入登録→編集→削除、全件合計、不要な横スクロールなしを実APIで検証。PC1440pxの表、スマホ375pxのカードと全画面フォームを画像で確認した。画像はGit対象外のtest-resultsへ保存。固定ナビ・safe area・VisualViewport構造は既存基盤を再利用し、既存の全幅ナビ/カレンダー検査も維持する。

予定詳細→子の支出フォームをキーボードで操作し、Tab/Shift+Tab循環、保存成功で子だけ閉じること、親表示中のbody固定、最後のEscapeで解除を確認。RTLでは子だけのEscape・親へのフォーカス復帰、親子同時unmount時のスクロール復元を追加検査した。既存の未保存破棄確認・背景操作防止・保存中の終了禁止も維持する。

発見と対処：スマホの「詳細・編集」とARIA名が異なるため一致する表現に修正。解除や通信失敗直後の検査は、処理完了/ボタン再有効化を待ってから次の操作を行うよう修正した。カレンダー統合テストでは初回の遅延モジュール変換を待つ時間を個別に確保し、新しく呼ぶカテゴリ/取引APIのモックも契約通りに更新した。

### 実行環境と未実施

WSL Ubuntu、Node22.23.5/npm10.9.9、uv0.13.8/Python3.12.3。前回同様、Linuxツール・共有ライブラリ・日本語フォントは/tmp。pytest/E2Eはサンドボックス制約外のローカル実行、両サーバーは127.0.0.1限定。一時SQLite・ダミーユーザーを作るLS-09のserve_api.pyを変更せず再利用し、開発DB/.env/実データは読み書きしない。

WebKitは/tmp版の起動ラッパーで共有ライブラリを参照し、標準のホスト要件検査で未使用の動画依存などが検出されるためPLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1を設定した。ブラウザ本体・UI検査の省略や変更はない。通常環境はREADMEのinstall --with-depsで準備する。

未実施：実機iPhone/Android、実Safari、ノッチ/仮想キーボード、スクリーンリーダー実機、性能の大規模データ計測。WebKitエミュレーションを実機確認済みとは扱わない。LS-11のホーム月次指標・予算UIは未着手。追加依存なし。重大な既知の未解決事項なし。PRはマージせずChatGPTレビュー待ち、CIの最新結果はPRのChecksを参照する。

## LS-11 検証記録（2026-11-14、Asia/Tokyo）

Issue #11。開始時は指定ブランチ `feat/LS-11-dashboard-budget`、HEADはLS-10マージ済みの `b7708ff`。追跡済み変更5ファイルと未追跡17ファイルがあり、変更前に `/tmp/lifesync-ls11-resume/interrupted-work.tar.gz` と差分を保存した。GitHubのmainとHEADの一致、依存Issue #7/#8の完了を確認した。

### 中断前と再開後

中断前から、ホーム4指標、月と履歴、Recharts/表、7日間予定、予算CRUD/消化率/未設定/0円/超過、共有再取得の実装とLS-11の単体/E2Eテストが存在した。中断前の実行結果を示すLS-11の検証記録はなく、成功とは扱っていない。

再開後は、ホームの予定追加を既存EventDialogへ接続し、保存後の予定再取得を検証した。予算保存時に起点ボタンが読込中に消える場合のフォーカス復帰を常設見出しへ修正。新規E2Eのボタン名を修正し、既存カレンダーテストと予定日付が重ならないようダミーデータを分けた。既存smokeのstatus選択をAPI接続へ限定し、レイアウト検証は予算の読込後にスクロールするよう更新。READMEと設計判断も追記した。

### 実行した検証

| 検査 | 結果 |
| --- | --- |
| `npm run lint` | 成功、警告0 |
| `npm run typecheck` | 成功 |
| `TZ=UTC npm test -- --maxWorkers=2` | 15ファイル・153件成功 |
| `TZ=America/Los_Angeles npm test -- --maxWorkers=2` | 15ファイル・153件成功 |
| `npm run build` | 成功。グラフ/カレンダーは別chunk、サイズ警告なし |
| `npm run test:e2e -- --workers=2`（Chromium） | 55件成功（LS-11の12件＋既存43件）、約2.2分 |
| `.venv/bin/ruff check .` / `ruff format --check .` | 成功、40ファイル整形済み |
| `.venv/bin/mypy` | 31ソース成功 |
| `.venv/bin/pytest -q` | 293件成功、既存Starlette/HTTPX非推奨警告1件 |
| `git diff --check` | 成功 |

T-01/T-02の収入100000・支出1200/800・収支98000・予算30000・残額28000をUI/APIで確認。グラフの棒・ツールチップ・表・合計、カテゴリからの家計簿絞り込み、予算未設定→0円→正額→35000円支出で5000円超過/116.67%→予算削除後の取引保持を検査した。保存した支出の集計再取得、予定詳細から登録した支出の全期間/家計簿/月次への一度だけの計上、ホームからの予定追加と再取得も対象にした。

単体では、不正金額/JSON/内部エラー非表示、通信失敗・409時の入力保持/古いversion再送防止、明示的な最新状態置換、二重送信防止、遅い旧月応答の破棄、カテゴリ合計不一致の拒否、100件超の予定ページング、進行中・終日排他終了・JST月境界・7日後ちょうどの除外を検証した。

幅320/360/375/390/768/1024/1440pxでホーム/予算の主要操作と横スクロールなしを検査。日本語フォントで1440px/375pxホームと375px予算フォームを目視し、指標列、棒グラフと表、予定、全画面フォームと保存領域を確認した。画像はGit対象外の `frontend/test-results/` に保存。

### 環境・途中の失敗・未実施

WSL Ubuntu、Python3.12.3、uv0.13.8、Node22.23.5/npm10.9.9。既存の依存とロックを維持し、Linuxツール・不足共有ライブラリ・日本語フォントを/tmpへ用意した。pytestはサンドボックス内のTestClient停止を終了し、制約外で全件を実行。E2Eも制約外のループバック限定サーバーと既存serve_api.pyの一時SQLiteを使い、開発DB/.env/実データを読み書きしていない。

最初のVitest既定並列とE2E同時実行では既存CalendarUIの409テストが5秒の上限に達した。同時実行を避け並列数2でUTC/米国時間の全件成功を確認した。テスト上限や検証内容は緩めていない。初回E2Eは共有ライブラリ不足で起動失敗し、/tmpから読み込んで解消。その後、新規テストの名前照合・予定データの干渉、既存smokeの複数statusと読込前のスクロール検査を修正した。

未実施：実機iPhone/Android、実Safari/WebKitの今回の再実行、ノッチ/仮想キーボード、スクリーンリーダー実機、大規模性能計測。API契約・DBスキーマの変更がないため新規マイグレーションなし。GitHub ActionsはPRの実際のChecksを確認し、ローカル成功と区別して報告する。PRは作成のみ、mainへのマージは行わない。

## LS-12 検証記録（2026-11-28、Asia/Tokyo）

Issue #12。ブランチ `test/LS-12-mvp-verification`、開始基準はLS-11マージ済みの `fb5392a`。T-01〜T-19・重要E2E 5本と各テストの対応は `docs/LS-12-test-inventory.md` に記載した。2026-11-14に始めた未コミット作業（E2E追加・予定フォームの二重送信修正・性能計測）を引き継ぎ、全件を再実行した。

### 実行した検証

| 検査 | 結果 |
| --- | --- |
| `ruff check .` / `ruff format --check .` | 成功、42ファイル整形済み |
| `mypy` | 31ソース成功 |
| `pytest -q` | 295件成功（性能データ生成の2件を追加）、既存のStarlette/HTTPX非推奨警告1件 |
| `npm run lint` / `npm run typecheck` | 成功、警告0 |
| Vitest（`TZ=UTC` / `America/Los_Angeles` / `Asia/Tokyo`、`--maxWorkers=2`） | 3回とも16ファイル・154件成功 |
| `npm run build` | 成功 |
| Playwright Chromium（`--workers=2`） | 68件成功（LS-12で13件追加）、2.4分 |
| Playwright WebKit（WPEヘッドレス、`--workers=2`） | 68件成功、3.4分 |
| 性能 `uv run python -m scripts.benchmark_api` | 8条件すべてp95 ≤ 500ms（下表） |

### 性能（NFR-05）

固定シード1201で収支10,000件・予定2,000件（＋他ユーザーの番兵各1件）を一時SQLiteへ作成し、127.0.0.1のuvicorn 1プロセスへHTTP/1.1 keep-aliveで順次送信した。各条件ウォームアップ5回を別枠とし、100回の全サンプル・状態コード・期待件数と環境を `docs/benchmarks/LS-12-local.json` に保存。環境：WSL2 Ubuntu 24.04、Intel Core i7-1255U（論理12）、メモリ8GB、Python 3.12.3、SQLite 3.45.1、WALなし。

| 条件 | p50 | p95 |
| --- | --- | --- |
| events 典型月（50件/全400件） | 9.12ms | 13.05ms |
| events 予定集中ページ | 12.39ms | 16.33ms |
| transactions 典型月 | 12.03ms | 16.16ms |
| transactions 集中ページ | 17.35ms | 23.46ms |
| transactions 絞り込み | 11.83ms | 15.69ms |
| summary 典型月 | 16.49ms | 24.95ms |
| summary 集中月 | 30.50ms | 41.23ms |
| budget | 5.79ms | 9.16ms |

全条件で成功率100%・目標500ms以下。2026-11-14の初回計測（p95 7.53〜31.69ms）とも同程度で、JSONは最新コードでの2回目に置き換えた。ローカル単独利用の基準であり、公開環境やPostgreSQLの性能を示すものではない。

### LS-12で追加・強化した検証

- 重要E2E：予定詳細から登録した支出のID・event_idと、再訪時の予定詳細合計、予定月の支出0円を確認。予定削除後の取引の取引日・カテゴリ保持と予定404を追加した。
- 結果不明POST：実DBへコミットした後に応答を遮断し、保存中の二重submit・Escapeでも書き込み1回、DBの件数1・合計1,200円、入力保持と「登録済みの可能性」表示を確認した。
- キーボードのみ：375/1440pxで予定作成→直近予定→予定詳細→支出追加→既存支出紐付け→予算の不正値・保存・破棄確認とフォーカス復帰。
- 表示：320/360/375/390/768/1024/1440pxで、予定名120字・メモ2,000字・支出メモ500字・999,999,999円の収支と予算を、ホーム・予定詳細/編集・収支編集・予算編集/削除確認で検査した。横スクロールなし、Dialog内の横はみ出しなし、保存ボタン到達、指標金額の1行表示。表示中のフォーム部品のラベル・エラー関連付けと、単色背景上の文字コントラスト（WCAG AA相当の比率）を限定的に自動検査した。完全なWCAG適合やスクリーンリーダー対応の証明ではない。
- タイムゾーン：ブラウザTZをAsia/Tokyo・UTC・America/Los_Angelesとし、2026-12-31T15:00Z（JST元日）で当月=2027-01・取引日初期値2027-01-01・翌日の未来日拒否、2024-02-29→03-01の日移動を確認した。PlaywrightのTZ既定をAsia/Tokyoにし、CIのVitestに日本時間の実行を追加した。
- 時計の固定：テスト専用にブラウザ時計（`fixtures.ts`）とAPIの業務日 `today_jst`（`serve_api.py`）を2026-11-14へ固定し、実行日による結果の揺れを除いた。Vitestも同じ時刻に固定。本番の時計は変更していない。

### 発見と対処

- 予定フォームを同一フレームで2回submitするとPOSTが2回送られた。`EventForm` に同期refの送信ロックを追加し、`EventForm.test.tsx` で再現・修正を確認した。
- 375px以下のホームで999,999,999円の指標が「￥999,999,99／9」と数字の途中で折り返した。カードをコンテナにし、金額文字列が長いときだけ幅に合わせて縮小（下限12px、通常の金額は従来の18〜26px）。実測した文字幅（Noto Sans CJK太字で最大約0.69em/字）にOSフォント差の余裕を足して0.75em/字で計算する。320pxでも1行表示となり、E2Eに1行判定を追加した。
- PR #31の初回CI（1ワーカー）で、LS-10の既存E2E「実409の更新・削除…」が1件失敗した。削除確認ダイアログが最新の取引を読み込み終える前にテストが別の更新を送っていたため、遅い環境では読込が後になり、ダイアログが最新versionで削除に成功して409にならなかった（アプリは正しく動作）。確定ボタンが有効になる（読込完了）まで待ってから別の更新を送るよう修正し、検証条件は変えていない。同テストを1ワーカーで10回連続、E2E全件を1ワーカーで68件成功させた。予定の削除確認は表示済みの予定を使い再読込しないため同じ競合はない。
- ログに出る `Failed to fetch dynamically imported module` は、カレンダー描画モジュールの読込失敗を意図的に注入するテスト由来。

### 環境・未実施

WSL2 Ubuntu 24.04、Node 22.23.5/npm 10.9.9（Linux版）、uv 0.13.8、Python 3.12.3。再起動で以前/tmpに置いた道具が消えたため、Linux版Nodeとsudo不要のChromium/WebKit用共有ライブラリ・日本語フォント（Ubuntu公式パッケージを展開）を作業用の一時ディレクトリに用意した。WebKitのWPE起動ラッパーは `LD_LIBRARY_PATH` を上書きするため、同じ環境変数に一時ライブラリを足したラッパーと、リポジトリ設定を継承する一時設定（`executablePath` のみ変更）で実行した。ブラウザ本体・テスト内容・タイムアウトは変更していない。前回同様 `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` を設定。両サーバーは127.0.0.1限定、E2E/性能とも一時SQLiteのみを使い、開発DB/.env/実データは読み書きしていない。

未実施：実機iPhone/Android、実Safari（WebKitエミュレーションを実機確認済みとは扱わない）、ノッチ/仮想キーボード、スクリーンリーダー実機、完全なアクセシビリティ監査、WebKitのCI実行（CIはChromiumのみ）。E2Eのブラウザ言語は既定（en-US）のため、日付入力の表示形式は英語表記で、日本語ロケールでのネイティブ日付入力の見た目は未確認。1440pxの家計簿表では長いメモが行を縦に大きく伸ばす（横はみ出しはなし）ため、表示の簡略化はv0.1後の改善候補とする。API契約・DBスキーマ・依存ロックの変更はなく、マイグレーションなし。バックアップ/復元と空環境での再現はLS-13で行う。GitHub Actionsの結果はPRのChecksで確認し、ローカル結果と区別して報告する。

## LS-13 検証記録（2026-11-28、Asia/Tokyo）

Issue #13。ブランチ `feat/LS-13-backup-restore`、開始基準はLS-12マージ済みの `734bb60`（mainのCI成功を確認）。

### バックアップ/復元の自動テスト

`backend/tests/test_backup.py`（9件）。Alembic適用の一時SQLiteに2ユーザーを作り、実APIでT-01〜T-03相当（収入100,000、支出1,200/800を予定に紐付け、999,999,999円、予算30,000円と0円、他ユーザー555円）を登録して検証した。

- 取得→別パスへ復元：件数（ユーザー2/カテゴリ20/予定1/収支5/予算2）、紐付き2件2,000円、manifestの集計が一致。復元先を新しいアプリで開き、月次API（2026-11：収入100,000/支出2,000/収支98,000/残額28,000、2026-10：予算0・残額−999,999,999、2026-12：予算null）と予定詳細の全期間合計2,000円・2件が、元DBと復元DBで固定の期待値に一致。復元DBへの新しい接続で外部キー違反が拒否される。Linuxでは権限600。
- 書込みトランザクションが開いている最中の取得：コミット済みの状態だけが入り、検査も成功。
- 改ざん：manifestの集計変更・DB内容の変更（SHA-256不一致）・manifest欠落・未知のマイグレーション版を拒否し、復元先を作らない。
- 上書き防止：既存ファイルは `--replace` なしで拒否し内容不変。`-journal` があれば拒否。`--replace` では置き換え前の自動バックアップ（検査可能）を作り、復元後の月次合計を確認。バックアップ自身を復元先にできない。
- 失敗の明示：DBなし・未マイグレーション・SQLite以外のURL・`--keep 0`・元DBの外部キー違反で失敗し、途中ファイルを残さない。CLIは終了コード1で、トレースバックを出さない。
- 世代削除：`--keep 2` で古い2世代だけを削除し、同秒の連番も正しく並べる。命名規則外のファイルは残す。

### 空環境での再現

同じPC（WSL2 Ubuntu 24.04）で、作業ツリーとは別の空ディレクトリへ `feat/LS-13-backup-restore`（`c0258aa`）をcloneし、uv/npmのキャッシュも空のディレクトリを指定して、READMEの手順をそのまま実行した。

| 手順 | 結果 |
| --- | --- |
| `uv sync --locked` / `npm ci` | 成功（ロックどおり、キャッシュなしで取得） |
| `.env` 作成・UUID生成・`alembic upgrade head` / `current` / `history` | 0001 (head) |
| `python -m app.db.seed` ×2・`alembic check` | ユーザー1・カテゴリ10で重複なし、差分なし |
| 起動（`uv run --locked python -m app` / `npm run dev`） | 127.0.0.1:8000 / 127.0.0.1:5173 のみで待受、health・proxy・`/me` 正常 |
| ダミーデータ登録（Vite proxy経由のAPI） | 2026-11：収入100,000/支出2,000/収支98,000/予算30,000/残額28,000 |
| APIの起動中に `backup create --keep 7` → `verify` | 成功、権限600、件数・合計を表示 |
| 別パスへ `restore`、再実行 | 成功、2回目は上書きを拒否（終了コード1） |
| 予定1件・取引1件を削除→API停止→`restore --replace`→再起動 | 置き換え前のDBを自動退避、復元後のAPI状態（月次集計・件数4・予定1・紐付け2件2,000円）が削除前と完全一致 |
| Chromiumでホーム表示 | 復元後の指標・カテゴリ表を表示 |
| clone内の検査 | ruff・mypy・pytest 304件、lint・typecheck・Vitest 154件・build成功。`git status` は差分なし（DB/バックアップはGit対象外） |

ダミーデータのみを使い、開発DB・実データ・ユーザーの `.env` は読み書きしていない。cloneと一時データは作業用の一時ディレクトリに置いた。

### 実行した検証（作業ブランチ）

| 検査 | 結果 |
| --- | --- |
| `ruff check .` / `ruff format --check .` | 成功、44ファイル |
| `mypy` | 32ソース成功 |
| `pytest -q` | 304件成功（バックアップ9件を追加）、既存の非推奨警告1件 |

frontendの変更はない。GitHub Actionsの結果はPRのChecksで確認する。

### MVP完成条件（仕様10.4）の確認

| 条件 | 状態 | 根拠 |
| --- | --- | --- |
| FR-01〜09がMVP範囲で動く | 確認済み | LS-05〜LS-11の各記録、LS-12のE2E |
| 保存後のDB・一覧・カレンダー・月次集計が一致 | 確認済み | LS-12の重要E2E（`docs/LS-12-test-inventory.md`） |
| 10.1の重要ケースと主要E2Eが通る | 確認済み | LS-12対応表、CI |
| 指定幅・日本語・整数円・Asia/Tokyo・キーボード | 確認済み（エミュレーション） | LS-12（Chromium/WebKit、7幅、3TZ） |
| ローカルのみ、認証なしに外部接続しない | 確認済み | 127.0.0.1のみの待受を空環境で確認、Host/Origin制限（T-19） |
| 空環境からREADMEで再現 | 確認済み（同一PCのWSL） | 上記「空環境での再現」 |
| バックアップから復元し件数と金額が一致 | 確認済み | 上記の自動テストと空環境での復元 |
| CI成功、DB/秘密情報/実データがGitにない | Gitは確認済み、CIはPRで確認 | 全履歴に `.db`/`.sqlite`/`.env`/`data/` なし |
| 重大な未解決不具合なし、制限と未検証を記録 | 確認済み | READMEの「v0.1の既知の制限」、本記録 |

### 未実施・制限

- 空環境の再現は同じPCのWSL（システムのPython 3.12.3と導入済みNode 22.23.5を使用）。別PC・Windowsネイティブ（PowerShell）・macOSでの再現は未実施。
- 実機スマホ・実Safari・スクリーンリーダー実機は未確認（v0.2a）。
- バックアップの自動実行・別ディスクへの転送・暗号化は利用者の設定に任せる。稼働中APIの自動検出はしないため、置き換え復元の前にAPIを停止する必要がある。
- PostgreSQLのバックアップ/移行はLS-17。

## LS-14 検証記録（2026-11-28、Asia/Tokyo）

Issue #14。ブランチ `feat/LS-14-auth-tailscale`、開始基準はLS-13マージ済みの `e4d82e4`（mainのCI成功を確認）。D-01・D-07・D-09のユーザー回答と設計判断は `docs/decisions.md` に記録した。

### 実装の要点

- `ACCESS_MODE=remote`：全データAPIでセッション必須、変更系はOrigin一致＋`X-CSRF-Token` 必須。local user bypassなし。資格情報・https の `PUBLIC_ORIGIN`・ビルド済み画面がなければ起動を拒否。OpenAPI/ドキュメント無効、CSP等のヘッダー、APIは `no-store`。bindは常に `127.0.0.1`。
- 認証：scrypt（標準ライブラリ）＋RFC 6238 TOTP。5回失敗で15分ロック（倍増、最大24時間）。`__Host-` Cookie（HttpOnly/Secure/SameSite=Strict）、DBにはトークンのSHA-256のみ。14日無操作・30日で失効。
- マイグレーション0002（`auth_credentials`・`auth_sessions`）。管理CLI `python -m app.auth_admin`（setup/--reset/revoke-sessions/status）。
- フロント：ログイン画面、期限切れ時の再ログイン、remote時のログアウト。API呼び出しを `apiFetch` に集約しCSRFトークンを付与。`ACCESS_MODE=local` の動作・既存API契約は不変。新規依存なし。

### 実行した検証

| 検査 | 結果 |
| --- | --- |
| backend `ruff` / `format` / `mypy` | 成功（37ソース） |
| backend `pytest -q` | 324件成功（認証20件を追加、既存2件の期待値をマイグレーション0002に合わせて更新） |
| マイグレーション | 0001→0002適用、`alembic check` 差分なし、0002→0001→0002の往復 |
| frontend lint / typecheck / build | 成功。ビルドのindex.htmlにインラインscriptなし（CSPと両立） |
| Vitest（UTC/米国/日本） | 各160件成功（認証6件を追加）。米国時間で8回連続成功 |
| Playwright localモード（Chromium） | 68件成功 |
| Playwright remoteモード（自己署名HTTPS、Chromium / WebKit） | 各2件成功 |

認証のテストは、RFC 6238のテストベクトル、前後1ステップの許容と再利用拒否、未ログイン時の全データAPIの401、偽造Cookie、ループバックHost経由でも401（local bypassなし）、Cookie属性、CSRFトークンなし・誤り・Originなし・他Originの403、失敗の文言が共通であること、5回失敗後の429とRetry-After・倍増・解除、14日無操作と30日上限の失効、ログアウト・資格情報再設定による失効、起動拒否（資格情報なし・PUBLIC_ORIGINなし/http・LOCAL_USER_IDなし・不正設定・画面未ビルド）、remoteのドキュメント非公開とセキュリティヘッダー、SPA配信とパス外ファイル非公開、localモードの不変、管理CLI（確認コード不一致で保存しない、--reset必須、セッション失効）を対象にした。CSRF検査とOrigin必須の判定は、意図的に外すと該当テストが失敗することを確認した。

remoteモードE2Eは一時SQLiteとダミー資格情報で、未ログインの401、誤コードの汎用エラー、ログイン後のCookie属性、UIからの支出保存（CSRFトークン付きで201）、トークンなしの同一オリジンfetchと他Originのリクエストが403で保存されないこと、ログアウト後に古いCookieで401になること、390px幅でのログイン・移動・再読込・ログアウトと横スクロールなしを確認した。

### 発見と対処

- 既存の依存関数を直接呼ぶテストとの互換のため、remoteのログイン検証を独立した依存関数に分け、`get_current_user` へ既定値付きのサブ依存として渡した。直接呼び出しでもremoteではセッションなしを401にする。
- 既存テストがアプリ作成後にルートを追加するため、SPA配信ルートはremoteの起動時にだけ最後に追加する。localモードではSPAルート自体が存在しない。
- 起動時の接続確認を挟んだため、既存のキーボードE2Eが画面表示前にTabを押していた。スキップリンクの表示を待ってからTabを押すよう修正した（最初のTabでスキップリンクに移る検証は維持）。
- テストファイルが1つ増えて並列実行の組み合わせが変わり、単体で約2秒かかる既存のCalendarUI 409テストが負荷下で5秒上限を超えた（main 6回中0回、ブランチ6回中3回、新規ファイルを除くと0回）。同じファイル内の重い描画テストと同じ個別上限10秒を設定し、検証内容は変えていない。
- WebKit（WPE）はTLSモジュールがなくHTTPSを開けなかったため、glib-networkingを一時ディレクトリへ展開して読み込ませた（ブラウザ本体・テストは不変）。

### 未実施（Issue完了に必要）

- **実機スマホでの入力確認**：Tailscaleのアカウント作成・PC/スマホへの導入・HTTPS証明書の有効化・`tailscale serve` は利用者の操作が必要なため未実施。READMEの手順で実施後、端末・OS・ブラウザ・入力した操作と、`tailscale serve` 経由でAPIに届くHost・接続元アドレスを本記録へ追記する。
- WSL上のAPIへWindowsのTailscaleから中継する構成での接続元アドレス（`127.0.0.1` か）は未確認。異なる場合は接続を403で拒否する（安全側）ため、実機確認時に必要なら設定を見直す。
- 実Safari・実機のスクリーンリーダー、パスワードマネージャー・認証アプリの自動入力は未確認。

## LS-15・LS-16 検証記録（2026-12-04、Asia/Tokyo）

Issue #15・#16 の最後の完了条件「仕様書に沿ったテストと未解決事項を記録する」の記録。対象はLS-16の画面までマージ済みの `main`（`6c5d644`）。実装はLS-15が #54（設計）・#55（バックエンド）・#56（画面）、LS-16が #57（設計）・#58（バックエンド）・#59（画面）。決定は `docs/decisions.md` の各節、設計は[カード設計書](LifeSync_card_payment_design.md)・[定期設計書](LifeSync_recurring_design.md)。本記録ではコードを変更していない。

### 実行した検証

| 検査 | 結果 |
| --- | --- |
| backend `ruff check` / `ruff format --check` / `mypy app` | 成功（53ソース） |
| backend `pytest -q` | 569件成功（うち `test_cards.py`・`test_recurring.py` が70件、マイグレーション0006・0007の個別テスト2件） |
| マイグレーション | `alembic heads` が `0007` の1つ。0006・0007の適用・ダウングレードで既存取引が変わらないことはpytestで確認 |
| frontend lint / typecheck | 成功 |
| Vitest（TZ=Asia/Tokyo / UTC / America/Los_Angeles） | 各258件成功（カード・定期関連の5ファイルで48件） |
| Playwright localモード（Chromium、`--trace off`） | 88件成功（`cards.spec.ts`・`recurring.spec.ts` は390px・1440pxの各2件） |

E2Eは、リポジトリが固定する `@playwright/test` 1.65.0 の同梱ブラウザが実行環境になかったため、設定ファイルを変えずに一時的な設定で `launchOptions.executablePath` だけを実行環境のChromium（158）に向けて実行した（一時設定はコミットしていない）。

### 設計書8章・7章の代表ケースとの対応

**LS-15（カード）**

| 代表ケース | 確認したテスト |
| --- | --- |
| 締め日当日・翌日、末日締め、2月、31日払いの短い月、翌々月払い、年またぎ | `test_billing_rule`（11通り）、フロントの同じ規則 `cardBilling.test.ts` |
| 11月購入・12月引き落としが12月の支出・予算・カテゴリに入る。カード未指定は購入日のまま | `test_card_expense_counts_in_withdrawal_month`、`test_0006_keeps_existing_card_expenses_and_downgrades_cleanly`、E2E `cards.spec.ts` |
| 確定額・支払済みで集計が変わらない（二重計上なし） | `test_confirmed_amount_and_paid_never_counted`、E2E `cards.spec.ts` |
| 請求の自動作成・自動削除、引き落とし日変更で計上月が追従 | `test_statement_list_and_detail`、`test_delete_transaction_detaches`、`test_withdrawal_change_moves_booking`、`test_delete_statement` |
| 422・他人の404・競合409 | `test_card_validation`、`test_billing_month_override`、`test_card_owner_isolation`、`test_card_crud_and_archive`、`test_statement_patch_paid_and_amount` |
| 支払方法・収入への変更・削除で請求から外れる。請求のあるカード削除は409 | `test_patch_to_cash_or_income_or_null_detaches`、`test_delete_transaction_detaches`、`test_card_name_unique_and_delete_with_statement` |
| 家計簿の月合計と月次集計が一致、TZがずれない | `test_list_filters_by_booked_month_and_matches_summary`、Vitestを3つのTZで実行 |

**LS-16（定期）**

| 代表ケース | 確認したテスト |
| --- | --- |
| 31日・29日の2月・4月（月末へ丸め）、年またぎ、開始日・終了日の境界、今日が支払日 | `test_scheduled_date_clamps_to_month_end`、`test_due_months_boundaries` |
| 自動記録の冪等性、停止中の月を再開後に記録しない、記録済みの月は定期の変更で変わらない | `test_auto_record_is_idempotent`、`test_auto_record_for_all_users`、`test_stop_and_resume_does_not_backfill`、`test_patch_applies_only_to_unrecorded_months` |
| 取消で取引が消えスキップ、作り直されない。スキップの解除。家計簿での削除でスキップ | `test_cancel_deletes_transaction_and_skips`、`test_skip_and_record`、`test_record_skipped_due_month_creates_transaction`、`test_deleting_transaction_skips_month_and_links`、E2E `recurring.spec.ts` |
| カード払いの定期が引き落とし月に計上され請求に1件だけ入る。収入の定期 | `test_card_recurring_books_in_withdrawal_month`、`test_income_template` |
| 予定は集計・家計簿の合計に入らない。所有者・競合・入力検証 | `test_month_listing_states_and_totals`、`test_ownership`、`test_create_validation`、`test_delete_template`、`recurring.test.ts`（`plannedTotals`） |
| 自動記録は実際に起動したアプリだけで動く | `test_only_served_app_auto_records` |

### 発見

- 今回の実行で失敗はなかった。E2E中にVite開発サーバーが `CalendarView.tsx` の動的importの失敗を1回ログに出したが、該当テストを含め全件成功した（開発サーバーの再読み込みと重なったものとみられ、再現は確認していない）。

### 未解決事項・制限

- **同時実行の自動記録**：同じ定期・同じ月の二重記録はDBの一意制約（`user_id, template_id, month`）で防ぎ、制約自体は `test_0007_recurring_constraints_and_downgrade_keep_transactions` で確認した。2つのプロセスが本当に同時に走るテストはない（SQLiteは書き込みが直列になるため）。PostgreSQLへ移行するLS-17で、並行実行時に一意制約違反がユーザー単位の巻き戻しと次回の再試行になることを確認する。
- **自動記録はアプリが動いている間だけ**：PCを止めていた間の月は次の起動時にまとめて記録する（設計どおり）。起動しないかぎり記録されないことは利用者向けにREADMEで説明済み。
- **暫定のまま利用者の確認を待つ点**（`docs/decisions.md`）：土日祝による引き落とし日の自動補正はしない（請求ごとに手動変更）、カード設定の変更は既存の請求を動かさない、金額が違った月の定期は家計簿の取引を直す。実際に使ってみて不便があれば見直す。
- **未実施**：実機スマホ・Safari（WebKit）でのカード・定期の画面確認、スクリーンリーダーでの確認。E2EはChromiumの390px・1440pxのみ。

## LS-17 PostgreSQL対応 検証記録（2026-12-04、Asia/Tokyo）

移行ツール・ユーザー登録は後続のPR。ここではアプリとマイグレーションがPostgreSQLで動くことを確認した。

| 実行 | 結果 |
| --- | --- |
| ruff check / ruff format --check / mypy | 合格 |
| pytest（SQLite） | 571件成功 |
| pytest（PostgreSQL 16、`LIFESYNC_TEST_POSTGRES_URL`） | 569件成功、2件スキップ（SQLiteの保存形式を見る小数金額のDB単体テスト。`decisions.md` 参照） |
| マイグレーションCLI（PostgreSQL 16）：upgrade head・current・check・seed 2回・downgrade base・upgrade head・check | 合格 |
| Playwright localモード（Chromium、`--trace off`） | 88件成功 |
| Playwright remoteモード（ビルド後） | 2件成功 |
| Vitest | 未実施（フロントの変更なし） |

E2Eは、固定の `@playwright/test` 1.65.0 の同梱ブラウザが実行環境になかったため、一時的な設定で `executablePath` だけを実行環境のChromiumに向けた（一時設定はコミットしていない）。E2EのAPIはこれまでどおりSQLite。

### 発見と対応

PostgreSQLで初めて全テストを流し、9件が失敗した。テストの書き方がSQLite専用だったもの（SQLiteのトリガー構文・`PRAGMA`・`sqlite_master`・保存文字列の比較・真偽値の0/1）は両方で動く形にし、次の4点はアプリ側を直した。

- **予定削除と紐付けの同時実行**：削除が外部キー違反の409になり、予定が残った。紐付け時に予定を共有ロックするよう修正。`test_link_and_event_delete_in_both_orders`（どちらが先に確定する場合も、修正前はPostgreSQLで失敗することを確認）と既存の競合テスト2件で確認。
- **月次集計の読取一貫性**：PostgreSQLの既定（READ COMMITTED）ではSELECTごとに時点が変わる。REPEATABLE READで読むよう修正し、`test_real_snapshot_with_commits_between_selects` をPostgreSQLでも実行（修正を外すと失敗することを確認）。
- **未初期化DB**：テーブルがないと500になった。SQLiteと同じ503に修正（`test_uninitialized_database_and_health`）。
- **マイグレーション0005のdowngrade**：PostgreSQLでは削除順のため失敗した。順序を修正（`test_0005_downgrade_keeps_income_and_shifts`、`test_empty_database_and_migration_reproduction`）。

### 未解決事項

- 月次集計以外の複数SELECTの読み取りはREAD COMMITTEDのまま（`decisions.md`）。
- 定期の自動記録を2プロセスで同時に走らせる確認は後続のPRで行う。

## LS-17 移行ツール 検証記録（2026-12-04、Asia/Tokyo）

| 実行 | 結果 |
| --- | --- |
| `tests/test_migrate_to_postgres.py`（PostgreSQL 16） | 9件成功 |
| 手動リハーサル（ベンチマーク用の固定データ：取引10,001件・予定2,001件・2ユーザー） | リハーサル成功（約3秒、移行先は空のまま）→ 本番の移行成功 → 同じ移行先への2回目は「空ではありません」で失敗 |

テストの移行元は、2ユーザーそれぞれが全17テーブルにデータを持つSQLite（APIで作成）。年越しの時刻付き予定・閏年前後の終日予定・最大金額999,999,999円・0円予算・カード払い・確定済みの給与とシフト休憩・自動記録された定期・ログイン情報とセッション・マイクロ秒付きのUTC時刻を含む。

| 完了条件・検証項目（Issue #17） | 確認したテスト |
| --- | --- |
| 件数・UUID・日時・日付・整数金額・FKの一致 | `test_migrate_copies_everything_and_matches`（ツールの検査に加え、テスト側で全テーブルを主キー順に読み直して比較。PostgreSQLの日時が `timestamp with time zone` であること） |
| 月別・カテゴリ別の合計の一致 | 同上（ツールの検査）と `test_apis_read_the_same_after_migration`（2ユーザーそれぞれで月次集計・家計簿・予定・予算・請求・定期・シフトのAPI応答が移行前後で同一） |
| 認証の引継ぎ | 同上（移行後も同じパスワード＋コードでログインでき、セッションが残る） |
| 失敗時に何も残らない（復旧） | `test_difference_rolls_back`（1件の金額を変えると検出して巻き戻し、メッセージにデータを含まない）、`test_refuses_non_empty_target_and_keeps_it`、`test_refuses_wrong_revisions_and_kinds` |
| リハーサル・移行元を変えない | `test_rehearsal_rolls_back`、`test_source_is_not_modified` |

### 未解決事項

- 実データのバックアップのコピーでのリハーサルは未実施（Q-04により公開先が決まってから。New さんのPCで行う）。
- PostgreSQLで書き込みを再開した後にSQLiteへ戻す手段はない（設計書4.1）。


## LS-17 公開モード（複数ユーザー）検証記録（2026-12-04、Asia/Tokyo）

| 実行 | 結果 |
| --- | --- |
| ruff / format / mypy | 合格 |
| pytest（SQLite） | 572件成功、33件スキップ（PostgreSQLが必要な移行・公開モードのテスト） |
| pytest（PostgreSQL 16） | 607件成功、2件スキップ（SQLite専用の小数金額のDB単体テスト） |
| ESLint / tsc / build | 合格 |
| Vitest（TZ=UTC / America/Los_Angeles / Asia/Tokyo） | 各266件成功 |
| Playwright local / remote / public（Chromium、`--trace off`） | 88件 / 2件 / 2件成功 |

Playwrightは、同梱ブラウザが実行環境になかったため一時的な設定で `executablePath` だけを実行環境のChromiumに向けた（一時設定はコミットしていない）。localの `dashboard.spec.ts`「月の前後・当月・再読込・戻る進む…」が1回だけ失敗し、単独・ファイル単位の再実行（3回）では合格した。原因の候補として、ログイン画面の状態を持つ `AuthGate` がブラウザの戻る・進むで再描画され、そのたびにアプリ全体へ新しい値を渡していた点を直した（値を固定）。その後の再実行（2回）でも合格。

### 完了条件との対応（Issue #17）

| 完了条件・検証項目 | 確認したテスト |
| --- | --- |
| 2ユーザー分離 | `tests/test_public_isolation.py`：2人が全テーブルにデータを持つ状態で、Bobの読み取りAPI 21種にAliceのID・金額・名前・メールが一切出ない／Aliceの予定・取引・勤務先・シフト・カード・請求・定期・給与の確定・定期の記録の詳細・変更・削除・取消がすべて404／Aliceのカテゴリ・予定・カード・勤務先を指定した登録が404・422でDBに混ざらない／集計はそれぞれ自分の金額だけ／片方のログアウトがもう片方に影響しない。E2E `public.spec.ts` で画面からも確認 |
| 認証引継ぎ | `test_takeover_of_the_existing_user`（既存ユーザーにメールを設定し、同じID・パスワード・二段階認証でログインできる。他人のメールは設定できない）、`test_migrate_copies_everything_and_matches`（移行後も同じログイン情報でログインできる） |
| 移行件数・合計、UUID・日時・金額・FK | 「LS-17 移行ツール 検証記録」を参照 |
| 復旧 | 移行の失敗時に移行先が空のまま（同上）、パスワード再設定（`test_password_reset`・`test_two_step_verification_is_required_when_enabled`・E2E） |

### 公開モードのアカウント（設計書3章）

| ケース | 確認したテスト |
| --- | --- |
| 登録→確認メール→確認→ログイン、初期カテゴリ11件、未確認はログイン不可 | `test_sign_up_verify_login_and_own_data`、E2E |
| 登録済みのアドレスを上書きしない・登録の有無を応答で明かさない | `test_existing_address_is_never_overwritten_and_not_revealed`、`test_password_reset`（未登録アドレスも202でメールなし） |
| 同時に同じアドレスで登録しても1人分 | `test_parallel_sign_ups_with_one_address_make_one_account` |
| リンクの有効期限・1回限り・再送で古いリンクが無効 | `test_verification_link_expires`、`test_reset_link_expires_after_an_hour`、`test_unverified_sign_up_again_replaces_the_link` |
| 入力の誤りは項目名だけ返し、値（パスワード・メール）を出さない | `test_sign_up_validation`（4通り） |
| 二段階認証の設定・解除、設定済みはログインと再設定にコードが必要、誤コードでリンクが無効 | `test_two_step_can_be_turned_on_and_off`、`test_two_step_verification_is_required_when_enabled`、Vitest `AccountPage.test.tsx` |
| ロックはアカウント単位 | `test_lockout_is_per_account` |
| `local`・`remote` では公開用APIが404、`remote` のログインは従来どおり | `test_public_endpoints_only_in_public_mode`、`test_remote_login_takes_no_email_and_needs_the_code`、E2E remote |
| 起動条件（https・PostgreSQL・メール送信・console はPC内のみ） | `test_public_mode_refuses_to_start`（4通り） |

### 未解決事項

- メール送信サービス、公開先、登録・ログイン・メール送信のIP単位のレート制限、退会、認証アプリを失くした公開ユーザーの復旧はLS-18。
- 実機スマホ・Safariでの登録・ログイン画面の確認は未実施（公開先が決まってから）。
- 実データのバックアップのコピーでの移行リハーサルは未実施（Q-04）。
