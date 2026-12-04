# LS-02 依存・互換性の記録

確認日：2026-11-13（Asia/Tokyo）。安定版のみを採用し、解決結果を `backend/uv.lock` と `frontend/package-lock.json` に固定する。Pythonは3.12系、Nodeは22系を作業基準として暫定採用した。

## 実行環境と主要依存

| 対象 | 採用バージョン | ライセンス |
| --- | --- | --- |
| Python / uv | 3.12（検証3.12.3）/ 0.13.8 | PSF / MITまたはApache-2.0 |
| Node.js / npm | 22.23.5 / 10.9.9 | MIT / Artistic-2.0 |
| FastAPI / Uvicorn | 0.162.5 / 0.54.0 | MIT / BSD-3-Clause |
| Pydantic / pydantic-settings | 2.14.3 / 2.16.2 | MIT |
| SQLAlchemy / Alembic | 2.1.8 / 1.20.1 | MIT |
| React / React DOM | 19.3.1 / 19.3.1 | MIT |
| TypeScript | 5.9.3 | Apache-2.0 |
| Vite / React plugin | 8.3.8 / 6.3.0 | MIT |
| Tailwind CSS / Vite plugin | 4.3.5 / 4.3.5 | MIT |
| FullCalendar core・react・daygrid・timegrid・interaction・luxon3 | 全て6.1.22 | MIT |
| Luxon / Recharts | 3.7.2 / 3.10.1 | MIT |
| Ruff / mypy / pytest / HTTPX | 0.17.5 / 2.4.1 / 9.2.0 / 0.28.1 | MIT / MIT / MIT / BSD-3-Clause |
| ESLint / typescript-eslint | 10.14.0 / 8.72.2 | MIT |
| Vitest / jsdom | 5.1.0 / 26.1.0 | MIT |
| Testing Library React / jest-dom | 16.3.3 / 7.0.1 | MIT |
| Playwright | 1.65.0 | Apache-2.0 |

その他の直接依存の正確な版は `package.json`、推移依存はロックを参照する。上記ライセンスは配布パッケージのメタデータで確認した主要依存の記録であり、全推移依存の法的審査を意味しない。

## 互換性確認と選定理由

- [Vite公式](https://vite.dev/guide/) と [Vitest公式](https://vitest.dev/guide/) を確認。配布メタデータ上、Vite 8はNode 20.19以降または22.12以降、Vitest 5はNode 22.12以降の対応系列を要求する。ESLint 10はNode 22.13以降が必要なため、Node 22.23.5で統一した。npmのengine-strictで不適合環境を検出する。
- React DOM 19.3.1のReact要件、FullCalendar React 6のReact 19対応、Recharts 3のReact 19対応を各パッケージのpeerDependenciesで確認。`npm ls --all` による依存整合確認とReact起動・ビルドで検証する。
- Tailwind 4は [公式Vite連携](https://tailwindcss.com/docs/installation/using-vite) の `@tailwindcss/vite` とCSSの `@import "tailwindcss"` を使用。旧majorの初期化手順は使わない。
- FullCalendarは6系の安定版を同一patchに揃えた。現行公式サイトの7系とは設定が異なるため、[採用タグのLuxon3公式README](https://github.com/fullcalendar/fullcalendar/blob/v6.1.22/packages/luxon3/README.md) に従い、名前付きタイムゾーンのプラグインと `Asia/Tokyo` を使う。標準プラグインのみを導入しPremiumは使用しない。7系への移行は別途互換性確認を行う。
- FullCalendarの最小描画テストはUTCと米国時間のプロセスで実行し、日本時間の月境界と終日予定の終了日を含まない表示を検査する。業務カレンダー画面はLS-09で作成する。
- [FastAPI公式](https://fastapi.tiangolo.com/tutorial/first-steps/) のアプリ定義を基にhealth APIを作成。Python側のRequires-Pythonは全直接依存が3.12で満たされ、uvの解決・型検査・APIテストを通す。
- SQLAlchemy/Alembicは採用依存としてロックする。DB作成・マイグレーションはLS-03の範囲。Router、Query、フォーム、Dialogなどは利用する後続Issueで必要な分だけ追加する。

## 監査と更新

初回導入時のVitest 3等に対する監査結果を受け、Vite 8・Vitest 5へ更新した。ESLintとtypescript-eslint配下のminimatchについては [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) の修正版11.0.1を `overrides` で固定した。lintとテストで互換性を検証する。上流の依存更新で不要になればoverrideを削除する。

最終の `npm audit` は開発依存を含め検出0件（確認時点）。将来の無脆弱性を保証するものではない。依存更新時は公式仕様・peer dependency・ライセンスを再確認し、両ロック、検査、起動テスト、この記録を更新する。

## LS-08の追加依存（2026-11-14）

- `react-router` **7.18.5**（MIT）を直接依存に追加し、package-lock.jsonへ固定。4画面・404・SPA遷移・アクティブ表示・履歴とクエリの同期を1つの既存ライブラリに任せるため。[React Router 7の宣言的モード](https://reactrouter.com/7.18.5/start/declarative/installation)を使用し、Viteのフレームワークプラグインは導入しない。
- npm配布メタデータのenginesはNode >=20、peerDependenciesはReact/React DOM >=18。既存Node 22.23.5 / React 19.3.1 / Vite 8.3.8のまま、`npm ls react-router react react-dom --depth=1`、lint・型検査・build・実ブラウザで整合性を確認した。`npm audit --omit=optional` は検出0件。
- フォームとDialogには追加依存なし。[HTML標準dialog](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element)のshowModalとReactを使う。jsdomの未実装部分はテストだけのshimとし、Chromium/WebKitで実際のモーダル・フォーカス・背景inertを検証する。
- 整形にPrettier 3.10.1を一時実行したが、プロジェクト依存・スクリプト・ロックには追加していない。

## LS-09の利用確認（2026-11-14）

追加・更新した依存はない。既存FullCalendar 6.1.22（core/react/daygrid/timegrid/interaction/luxon3）、Luxon 3.7.2、React 19.3.1、React Router 7.18.5を維持する。v7とPremiumは使わない。

[公式v6 Luxon資料](https://legacy.fullcalendar.io/v6/luxon)と[datesSet](https://legacy.fullcalendar.io/v6/datesSet)に従い、名前付きAsia/Tokyo、表示範囲の排他的終了、日本語/月曜始まりを設定した。v6 React接続はportal更新時にflushSyncを使用するため、gotoDate/changeViewはReactのcommit外のフレームへ予約して警告を避ける。FullCalendarの描画部分をReact.lazy/Suspenseへ分け、読込失敗は境界コンポーネントで安全な再読み込み案内へ変換する。

## LS-17の追加依存（2026-12-04）

- `psycopg[binary]` **3.3.9**（`psycopg` と `psycopg-binary`、いずれも LGPL-3.0-only）をバックエンドの直接依存に追加し、`uv.lock` へ固定。SQLAlchemy 2系の `postgresql+psycopg://` 方言で使うPostgreSQLドライバ。[SQLAlchemyのpsycopg方言](https://docs.sqlalchemy.org/en/20/dialects/postgresql.html#module-sqlalchemy.dialects.postgresql.psycopg)を確認した。
- binary版はlibpq・OpenSSLなどを同梱したwheelで、PCにPostgreSQLのクライアントを入れなくても動く。LGPLのライブラリを改変せずに動的に読み込むだけで、LifeSync自体のライセンスには影響しない（配布する場合はライセンス表示を同梱する）。
- 検証はPostgreSQL **16**（ローカルとCIの `postgres:16` コンテナ）。SQLiteの利用・既定値は変わらない（`DATABASE_URL` 省略時はこれまでどおり `data/lifesync.db`）。
