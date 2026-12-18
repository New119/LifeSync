# LifeSync — Agent Instructions

このファイルは、Codexなどの実装エージェントがLifeSyncを変更する際のルールです。

## 読むもの（資料は全文を読まず、該当箇所だけ読む）

1. このファイル（毎回すべて）と、作業するGitHub Issue・依存Issue、対象部分の既存コードとテスト
2. 下の索引で作業に当たる行の資料。見出しやキーワードで探し、該当する節だけを読む

| 作業内容 | 読む箇所（`docs/` 以下。仕様の正本は `LifeSync_design_spec_v0.1.md`） |
| --- | --- |
| どの作業でも | `decisions/00-common.md`（ユーザー確定事項・D-01〜D-11・MVP範囲） |
| 開発環境・DB・API共通・UI共通・依存 | 仕様書4〜7章の該当節、`dependencies.md`、`decisions/10-foundation.md` |
| 予定・カレンダー | 仕様書の予定に関する節、`decisions/20-events.md` |
| 収支・予算・集計 | 仕様書1.4と収支・予算に関する節、`decisions/30-money.md` |
| カード払い | `LifeSync_card_payment_design.md`、`decisions/31-cards.md` |
| 定期支払い・定期収入 | `LifeSync_recurring_design.md`、`decisions/32-recurring.md` |
| シフト・バイト収入・給与 | `LifeSync_shift_income_design.md`、`decisions/40-shift-income.md` |
| 時間割・出席率 | `LifeSync_timetable_design.md`、`decisions/50-timetable.md` |
| 認証・スマホ接続・バックアップ・検証 | README.md の該当節、`decisions/60-ops.md` |
| PostgreSQL・複数ユーザー・一般公開 | `LifeSync_postgres_multiuser_design.md`、`LifeSync_public_ops_design.md`、`decisions/70-public.md` |
| 起動・テスト・CI | README.md「開発の始め方」「検査・テスト」、`verification.md` の該当節 |

**迷ったとき**：索引に当てはまらない、または読む箇所が分からないときは、資料を見出しやキーワードで検索し、見つかった該当箇所だけを読む。それでも分からなければ、推測で進めずに作業を止めて質問する。

**金額の計上・認証・データ削除・外部公開に関わる変更**では、索引や検索の結果にかかわらず、該当する決定事項（`docs/decisions/` の該当ファイル）を必ず読む。

## タスク単位で作業

- **1回の依頼で原則1 Issueだけ**実装する。先回りしてMVP対象外の機能を増やさない。
- 変更前に作業方針・変更対象を短く述べる。作業後に変更内容、実際に実行したテスト結果、未完了事項を日本語で報告する。
- ブランチを切って小さなPRを作成する。既存ファイルは確認してから変更し、無断削除しない。
- 仕様の衝突・未決定事項は `docs/decisions/` の該当する機能のファイルに「確定/暫定」を区別して記録し、索引 `docs/decisions.md` の表も更新する。金額の計上、データ消失、認証、外部公開に関わる判断は独断で変更しない。
- プロジェクト開始時はLS-01、その次はLS-02の順に進める。既存作業の完了を確認してから次へ移る。

## 採用する基本技術

Python/FastAPI、React/TypeScript/Vite、Tailwind CSS、FullCalendar、Recharts、SQLite。DBはSQLAlchemy + Alembicで管理する。依存関係の互換性を確認してバージョンとロックファイルを記録する。

API契約変更時はOpenAPI、フロントの型、関連するテストを更新する。DBスキーマ変更にはマイグレーションと適用検証を必ず含める。

## 業務上の守るべきルール

- 金額は日本円の整数で扱い、月次計上は `occurred_on`（購入・利用日）に基づく。ただし、カードを指定したカード払いの支出は、属する請求の引き落とし日で計上する（`docs/decisions.md` D-02、LS-15）。
- 時刻付き予定はUTC保存、表示と業務日付はAsia/Tokyo。終日予定は日付として保存し、終了境界は排他的とする。
- `user_id` はサーバーの `current_user` から取得し、一覧・詳細・関連リソースを所有者で絞る。
- 予定削除時は紐付けを解除し、取引は削除しない。
- 更新・削除の競合は `expected_version` を条件にした原子的操作で検出する。
- 予算未設定と0円予算を区別する。超過した予算残額は負数を許容する。
- カード購入とカード引き落とし、定期予定の実績化で支出を二重計上しない。

## セキュリティと実装範囲

- **未認証のv0.1は必ずPCのループバック（127.0.0.1）限定。** 外部から到達可能なbind、ポート公開、デプロイを勝手に行わない。
- 外部接続には認証、HTTPS、アクセス制御、CSRF対策などの設計確定が前提。CORSを認証の代わりにしない。
- `.env`、SQLite DB、バックアップ、ユーザーの実データ、秘密情報をコミットしない。ダミーの `.env.example` のみ追跡してよい。
- UIやAPIに個人の実取引データをハードコードしない。
- エラー時はデータやSQL・スタックトレースを外部に露出させない。
- テストを実施していない場合は「未実施」と明記し、合格と報告しない。

詳細な入力制約・API・テスト・Issue完了条件は、仕様書の該当箇所に必ず従うこと。
