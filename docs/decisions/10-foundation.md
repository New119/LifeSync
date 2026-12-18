# LifeSync 設計判断の記録：基盤（開発環境・DB・API共通・UI共通）

- [設計判断の記録（索引）](../decisions.md) の一部。2026-12-18に `docs/decisions.md` から機能別に分けた（本文は移動のみで変更していない。リンクの相対パスだけ直した）。
- 新しい判断は、このファイルの末尾に日付順で追記し、索引の表も更新する。

## LS-02：開発環境の暫定採用（2026-11-13）

対象：[Issue #2](https://github.com/New119/LifeSync/issues/2)。依存するLS-01は完了済み。上記LS-01の範囲・検証記録は当時の記録として保持する。

- Python 3.12系、uv 0.13.8、Node 22.23.5、npm 10.9.9を採用。具体的な依存版・ライセンス・公式資料と互換性確認は [依存記録](../dependencies.md)、実行結果は [検証記録](../verification.md) に記載した。これは環境構築上の暫定選択であり、D-01〜D-11のユーザー確定状況を変更しない。
- FastAPIの `GET /api/v1/health` とReactの接続確認画面のみを作成。healthはDB接続・所有者情報を持たない生存確認で、レスポンスを `{"status":"ok"}` に固定。OpenAPIとフロントの型・実行時検査・テストを揃えた。
- 起動コマンドはAPI・Viteとも127.0.0.1固定。Vite proxyは固定のAPIポートへ転送する。Host/Originの最小制限を設け、CORSは使用しない。認証・公開モードは追加しない。
- 設計書7.1の全フォルダは先に作らず、使用するものだけ追加。SQLAlchemy/Alembicは依存をロックするが、DB・マイグレーション・初期ユーザーはLS-03、共通エラーや所有者検証はLS-04、ナビ・業務画面はLS-08以降で実装する。health以外のAPIや書込みエンドポイントは未実装。
- FullCalendarは6.1.22を採用し、対応するLuxon3プラグインを使用。公式現行7系との差を依存記録に残し、UTC/米国時間の両環境で日本時間・終日境界の最小描画テストを実施する。カレンダー業務画面は追加しない。
- 依存監査の結果からVitest等の採用版を更新し、minimatchを修正版へ固定。フロントのルーティング・状態管理・フォーム等は使用開始時に依存を追加する。
- 仕様の業務ルール・公開境界の変更はない。D-01/D-09の実機接続・認証・公開先は未決のまま。マイグレーション、業務E2E、性能、バックアップ、実機確認は対応Issueで検証する。

## LS-03：DB基盤（2026-11-13）

第5章に従い同期SQLAlchemy Session、Alembicによる5テーブルを導入。アプリ起動時のDB作成は行わない。依存バージョン・API契約・公開境界の変更はない。

- 暫定の接続設定：ルート `.env` / 環境変数を使用。既定DBは絶対パスの `data/lifesync.db`、busy_timeoutは5000ms、WALなし。SQLAlchemyの[SQLite公式資料](https://docs.sqlalchemy.org/en/20/dialects/sqlite.html#foreign-key-support)に従い、接続ごとのPRAGMAはトランザクション外で適用する。
- LOCAL_USER_IDは設定されたUUIDを使い、起動時に生成しない。初期化では同じIDとカテゴリ自然キーへのINSERT競合を無視し、1トランザクションで完結する。カテゴリIDは所有者UUIDからUUIDv5で安定生成し、既存値を上書きしない。
- 監査日時・時刻予定は共通型でオフセット必須、SQLiteにはUTC naiveで保存しUTC awareへ復元。PostgreSQLはtimezone付きtimestamp。移行履歴はアプリの型に依存せず、物理型と方言対応の日付式を固定した。
- 第5章の制約に加え、SQLiteでも文字数・version正数・金額の整数性・予算の月初をCHECKで検査する。SQLiteは数値文字列や真偽値を型変換するため、元の入力型の拒否は後続APIの厳密検証で行う。未来取引日・カテゴリ種別一致・期待versionによる原子的更新は設計どおり後続サービス/APIの責務とする。
- 予定削除・カテゴリ削除・ユーザー削除のFKはRESTRICT。紐付け解除による取引保持のサービス処理はLS-05以降。D-01〜D-11の確定状況に変更はなく、PostgreSQL実機・認証・公開先は今回確定しない。

## LS-04：API共通基盤（2026-11-13）

LS-03マージ済みmainを起点にIssue #4のみ実装。DB構造・依存版・公開範囲の変更なし。追加の公開APIは `GET /api/v1/me` のみ。

- 現在ユーザーはFastAPI dependencyで設定のLOCAL_USER_IDを使い、同じリクエストの同期Sessionから取得する。ヘッダー・クエリ・bodyによる所有者選択を行わない。meの未知クエリは422。ローカルユーザー未設定・不正設定・ユーザー不在・未初期化DBは503とし、認証導入前の401は追加しない。
- Sessionの生成/closeをdependencyで統一し、サービスによる明示commitを前提とする。未commit分はclose時にrollback。Engineはアプリごとに遅延作成・終了時破棄し、healthは設定とDBから独立させる。[FastAPI公式のyield dependency](https://fastapi.tiangolo.com/tutorial/dependencies/dependencies-with-yield/) に従いfunction scopeで応答送信前にSessionを解放する。
- 所有者共通処理は小さな型付きSELECTヘルパーに限定。詳細はidとuser_idのAND、一覧はuser_idで絞り込むSELECTを返す。API専用repository抽象やCRUDは追加しない。
- 共通エラーは全てcode/message/fields/request_id。Pydanticの入力値・ctx・例外msgは露出させず、項目パスと安全な日本語を返す。予期しない例外はASGI境界で500へ変換し、SQL/スタックトレースを本文・共通ログに含めない。処理開始後のストリーミング障害は既送信応答を置換できないため再送しない（今回ストリーミングAPIなし）。
- Host拒否は400、Origin・接続元拒否は403、非JSON書込みは標準の415を暫定採用。405も共通形式へ統一。IntegrityErrorは409、OperationalErrorは503。他の想定外障害は500。将来の業務入力不整合はサービス側で適切に検証し、この汎用マッピングのみに頼らない。
- LS-02のTrustedHostMiddlewareは拒否がプレーンテキストになるため、ASGI境界の固定Host判定へ置換した。Vite proxyで使う5173とAPIの8000を許可し、Origin重複と非JSON書込みを拒否。CORSは導入しない。生の接続元127.0.0.1を確認し、転送ヘッダーを信頼しない。bindは両サーバーとも従来どおり127.0.0.1。
- request_idは常にサーバー生成UUID。全HTTP応答のX-Request-IDとエラー本文・共通ログを対応させる。認証・外部接続のD-01/D-09は未決のまま。公開用認証やreverse proxy経由の公開を今回許可しない。

## LS-08：共通ナビ・フォーム・レスポンシブ基盤（2026-11-14）

Issue #8のみ実装。第3・4章を優先し、既存API型・health接続確認を維持する。バックエンド・DB・認証・CORS・Host/Origin制限・127.0.0.1限定起動に変更なし。

- **確定（今回のユーザー指示）**：4画面と404、PCの224pxサイドバー、スマホの下部4項目ナビ、44px以上のナビ操作領域、指定色と16px/14px基準。追加・編集等の未実装業務操作は出さず、未取得の金額を0円で代用しない。
- **暫定（実装選択）**：React Router 7.18.5の宣言的ルーティングを追加。React 19/Viteを維持し、BrowserRouter/Routes/NavLink/useSearchParamsのみを利用する。互換性・MITライセンス・ロックの確認先はdependencies.md。状態管理・フォーム・Dialogの追加ライブラリは導入しない。
- **暫定（URL詳細）**：ホーム・家計簿・予算はmonth、カレンダーはdate/view、家計簿の種別は仕様書のUI例どおりtype=income/expense、全種別はtypeを省略する。view=month/week/day。APIのkindとは別のUI契約で、今回は業務APIへ変換・送信しない。category_id等は将来の画面のため保持だけ行う。
- 日付は0001〜9999年の実在するYYYY-MM-DD、月はYYYY-MMを厳密検査する。欠落・不正値はJST今日/今月、month表示、全種別へ戻す。不正URLをロード時に書換えず、操作で変えたキーだけ更新する。履歴は変更時にpushし、同値・無効な更新で履歴を増やさない。クエリを業務stateへ複製しない。UrlStateProviderに書込み直後の共有参照を置き、Routerの再描画前に月と種別を続けて操作しても古いクエリで上書きしない。戻る・進むの描画時にはURLの値へ同期する。スマホでは週/日選択を隠して既存URL値を保持し、実際のスマホ月表示はLS-09で接続する。
- **暫定（ナビ・操作）**：タブレットは開閉ボタン＋通常リンクの折り畳みナビ。メニュー選択・Escape・閉じるボタンで閉じる。画面移動時はh1へフォーカスし、文書タイトルを更新する。クエリ変更時は入力フォーカスを維持。モバイルは下部ナビ分の余白とsafe area、ダイアログは100dvhと内部スクロール・フッターで末尾を読める構成とした。
- **暫定（ダイアログ）**：HTMLのdialog.showModalを採用。ブラウザのtop layer/inertと共通Tab循環で背景操作を防ぐ。説明・タイトルをARIAで関連付け、Escape、初期フォーカス、終了時のフォーカス復帰、背景スクロール固定を共通化。open=false/アンマウントで閉じるため、再読込時は閉じる仕様どおり。
- 未保存状態は親がisDirtyで渡す。閉じる・Escapeは確認へ進み、編集継続なら入力DOMを保持し元のフォーカスへ戻す。確認画面のEscapeは編集継続。独自footerはrequestCloseを受け取ってキャンセルを接続し、親のonClose直接呼出しは保存成功等の確定終了に限定する。今回は実取引のフォームや保存APIを追加しない。
- 共通PageHeaderはcontrols/actionsスロットを持ち、将来の年月・今日・追加メニューを差し込める。画面の業務データの取得・集計・編集、FullCalendarの描画は対応する後続Issueの範囲。D-01〜D-11の確定状況は変更しない。
