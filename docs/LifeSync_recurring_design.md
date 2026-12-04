# LifeSync 定期支払い・定期収入 設計書

- 文書バージョン：0.1（2026-12-04）
- 対象：[LS-16 / GitHub Issue #16](https://github.com/New119/LifeSync/issues/16)（D-08）
- 前提資料：[要件定義・技術仕様書 v0.1](LifeSync_design_spec_v0.1.md)（正本）、[設計判断の記録](decisions.md)、[カード設計書](LifeSync_card_payment_design.md)、[AGENTS.md](../AGENTS.md)
- 状態：基本方針（0.2のR-01〜R-04）は**ユーザー回答で確定（2026-12-04）**。それ以外の細部は本書の「暫定」として実装し、利用後に見直す。

## 0. 要約

### 0.1 目標

家賃・サブスク・仕送りなど、毎月決まった日に決まった額が動くものを登録し、家計簿へ毎月1回だけ記録する。

### 0.2 確定した基本方針（2026-12-04 ユーザー回答）

| No. | 論点 | 確定内容 |
| --- | --- | --- |
| R-01 | 実績化の方法 | **支払日が来たら自動で家計簿に記録する**（D-08の「実績化はユーザー操作」を変更）。金額が違った月は家計簿の取引を直す |
| R-02 | 記録の取消 | 取り消すと**家計簿の取引も削除する**（LS-27の給与の取消と同じ）。削除する取引は実行前に表示する |
| R-03 | 対象 | **毎月の支出と収入**。年払いは対象外。バイト代はシフト機能（LS-24〜27）のまま |
| R-04 | カード払い | 記録するとカードを指定した支出1件になり、LS-15のルールで**引き落とし月に計上**（カードの請求にも自動で入る）。引き落としで別に計上しない |

### 0.3 既存仕様との関係

- 「収支は実績のみ・未来日不可」は変えない。記録するのは支払日（今日以前）になった月だけで、未来の予定は**保存せず計算で表示**し、収支・予算・カテゴリ集計に入れない。
- 仕様書5.4の「生成時は予定のみ」「実績化操作で1件のtransaction」は、R-01により「支払日が来たら自動で1件のtransaction」に変わる。重複防止（UNIQUE＋1DBトランザクション）は維持する。
- 仕様書5.4の「取消でoccurrenceを未実績へ戻す」は、自動記録で即座に作り直されてしまうため、**取消した月は「スキップ」として残す**（下記3章）。

## 1. 用語

| 用語 | 意味 |
| --- | --- |
| 定期 | 登録した毎月の支出・収入（`recurring_templates`） |
| 支払日 | 定期の毎月の日（1〜31。その月にない日は月末） |
| 記録 | 定期のある月の取引を家計簿に作ったこと（`recurring_occurrences.status='recorded'`） |
| スキップ | ある月を記録しないこと（取消した月、または先に「今月は払わない」とした月） |
| 予定 | まだ支払日が来ていない月。保存しない |

## 2. 自動記録

- 記録の条件：定期の `start_on` ≤ 支払日 ≤ min(今日（日本時間）, `end_on`) で、その月の記録・スキップがまだない月。
- 記録の内容：`occurred_on`＝支払日、金額・カテゴリ・支払方法・メモは定期の値。カードがあればLS-15の自動決定で請求に入れる。
- いつ記録されるか（暫定）：サーバーの起動時と、動いている間は10分ごと。定期の登録・変更時はその場で。サーバーが止まっていた間の月は、次の起動時にまとめて記録する（サーバーはPCで利用者が起動するため）。
- 重複防止：UNIQUE(user_id, template_id, month) と UNIQUE(transaction_id)。取引の作成と記録の行は同じDBトランザクション。
- 過去月の記録：`start_on` は今日の1年前より前にできない（422）。登録時に `start_on` を過去にすると、その日以降の支払日の月をまとめて記録する（例：今月1日から有効にすれば今月分を記録）。既定の `start_on` は登録日。
- 定期の変更（金額・日・カテゴリ等）は、まだ記録していない月だけに効く。記録済みの取引は書き換えない。支払日を今日より前の日へ変えると、その月がまだ未記録ならすぐ記録される。
- 停止は `end_on` を設定する（以後の月は記録しない）。再開は `start_on` を新しい日にして `end_on` を外す。停止していた間の月は `start_on` より前なので記録されない。

## 3. 取消・スキップ・家計簿での操作

| 操作 | 結果 |
| --- | --- |
| 記録を取り消す | 取引を削除し、その月はスキップになる（自動で作り直さない）。`expected_version` と取引の `transaction_expected_version` が必要 |
| スキップした月を「記録する」 | 支払日が来ていれば、その場で取引を1件作り記録に戻す。未来の月ならスキップを外して予定に戻す |
| 先の月を「今月は払わない」 | その月をスキップにする（予定の月のみ） |
| 家計簿で記録の取引を削除 | その月はスキップになる |
| 家計簿で記録の取引を編集 | そのまま有効（実績は取引が正） |

## 4. 表示

- 月の一覧 `GET /api/v1/recurring/month?month=YYYY-MM`：その月に有効な定期ごとに、支払日・金額・状態（`recorded` / `skipped` / `planned`）。`recorded` は取引の実際の金額。
- ホーム：今月の定期（記録済み・これから）。「これから」の合計は**収支・予算に含めない**と明記する。
- カレンダー：支払日に定期の印。記録済みは家計簿の取引として既存の金額表示に入り、予定は点線で区別する。
- 家計簿：定期で記録した取引に「定期：家賃」と表示。削除時は「この月の定期はスキップになります」と表示。

## 5. データベース設計

共通列・`UNIQUE(user_id, id)`・複合FKは既存方針どおり。

### 5.1 recurring_templates（定期）

| 列 | 型 | 制約・意味 |
| --- | --- | --- |
| name | 40文字 | trim後1文字以上。UNIQUE(user_id, name) |
| kind | 文字列 | income / expense |
| amount_yen | BigInteger | 1〜999,999,999 |
| category_id | UUID | 同所有者・同じ種別のカテゴリ（RESTRICT） |
| payment_method | 文字列 | cash / bank / credit_card / other |
| card_id | UUID、nullable | `kind='expense'` かつ `payment_method='credit_card'` のときだけ（CHECK）。credit_cardsへRESTRICT |
| day_of_month | Integer | 1〜31 |
| start_on | Date | 最初に記録しうる日 |
| end_on | Date、nullable | これより後の支払日は記録しない。`end_on >= start_on` |
| note | 500文字 | 取引のメモに写す |

削除：記録・スキップがあれば409（RESTRICT）。代わりに停止を案内。

### 5.2 recurring_occurrences（記録・スキップした月）

| 列 | 型 | 制約・意味 |
| --- | --- | --- |
| template_id | UUID | RESTRICT |
| month | Date | 月の1日。UNIQUE(user_id, template_id, month) |
| scheduled_on | Date | その月の支払日（記録時点） |
| status | 文字列 | recorded / skipped |
| transaction_id | UUID、nullable | UNIQUE。`status='recorded'` ⇔ 非null（CHECK）。transactionsへRESTRICT（取引の削除はサービス層でスキップに変えてから行う） |

### 5.3 マイグレーション（0007）

新規テーブルのみ。既存データは変わらない。0007を戻すと定期とその記録の行が消える（記録で作った取引は家計簿に残る）。

## 6. API設計

- `GET /api/v1/recurring-templates` → `{items}`（名前順）、`POST`、`GET/PATCH/DELETE /api/v1/recurring-templates/{id}`（`expected_version`）
  - 入力：`name, kind, amount_yen, category_id, payment_method, card_id?, day_of_month, start_on?（既定は今日）, end_on?, note?`
  - 応答：上記＋`card_name`、`created_at`、`updated_at`、`version`
- `GET /api/v1/recurring/month?month=YYYY-MM` → `{items: [{template_id, name, kind, category_id, payment_method, card_id, month, scheduled_on, status, amount_yen, occurrence_id, occurrence_version, transaction_id, transaction_version}]}`（支払日→名前順。plannedは occurrence 系が null）
- `POST /api/v1/recurring-templates/{id}/skip` `{month}`：予定の月をスキップ（記録済み・スキップ済み・支払日が来た月は409）
- `POST /api/v1/recurring-occurrences/{id}/cancel` `{expected_version, transaction_expected_version}`：記録を取り消し、取引を削除、スキップにする
- `POST /api/v1/recurring-occurrences/{id}/record` `{expected_version}`：スキップした月を記録（支払日前なら予定に戻す）
- 取引の詳細 `GET /api/v1/transactions/{id}` に `recurring`（`template_id`、`name`、`month`）またはnullを追加

## 7. テストすべき代表ケース

- 31日・29日の定期の2月・4月（月末へ丸め）、年またぎ、`start_on`・`end_on` の境界、今日が支払日。
- 自動記録の冪等性（2回・同時に実行しても1件）、停止中の月を再開後に記録しない、記録済みの月は定期の変更で変わらない。
- 取消で取引が消えスキップになり、次の自動記録で作り直されない。スキップの解除。家計簿での削除でスキップ。
- カード払いの定期が引き落とし月に計上され、カードの請求に1件だけ入る。収入の定期。
- 予定は月次集計・家計簿の合計に入らない。所有者・競合・入力検証。

## 8. 実装の分割

1. 設計書（本書）と決定の記録
2. バックエンド：テーブル・マイグレーション0007、定期のAPI、自動記録（起動時・定期実行）、取消・スキップ、取引との連動、テスト
3. 画面：定期の管理（家計簿の上部から）、ホーム・カレンダー・家計簿の表示、テスト

## 9. 対象外

年払い・週払い・隔月、金額が毎月変わるものの自動推定、通知、銀行連携、バイト代（シフト機能が担当）。
