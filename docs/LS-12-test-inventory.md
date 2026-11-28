# LS-12 検証対応表

開始基準：main fb5392a（PR #30マージ済み）、マージ後CI #22成功。専用ブランチ test/LS-12-mvp-verification。最終実行は2026-11-28（Asia/Tokyo）。実行結果・環境・発見事項は docs/verification.md の「LS-12 検証記録」を参照。

## 検証層の役割

- API/DBテスト（pytest）はAlembic適用の一時SQLiteと2ユーザー、TestClientで実ルート/サービス/制約を検査する。TestClientはTCP性能測定ではない。
- Vitestは純粋関数・DOM・モックfetch。グラフ入力は一部モックであり、実Recharts/通信/DBの証拠にはE2Eを使う。
- Playwrightはserve_api.pyの一時SQLiteと実HTTPを使う。422/通信遮断/XSS等の一部はrouteによる障害注入を併用する。ブラウザ時計は `fixtures.ts` で2026-11-14T03:00Z、APIの業務日 `today_jst` は2026-11-14に固定する（テスト専用。本番の時計は変更しない）。
- 性能は `backend/scripts/benchmark_api.py` が一時SQLiteへ固定シードのNFR-05データを作り、127.0.0.1のuvicornへ実HTTPで計測する。
- 複数幅の同一CRUDは表示検証として意図した反復。API/DOM/E2Eは層が異なるため維持する。同一層の不要な重複追加は避ける。
- 既知の不安定要因：FullCalendarの重いDOMでの全画面role検索、CPU負荷下の5秒上限、並列ファイル間の日付/データ干渉、読込前の座標検査。並列数2と固有データ・応答待ちを使い、検証条件は緩めない。

## 第10.1章 T-01〜T-19

| ID | 主な検証（pytest は backend/tests、E2E は frontend/tests/e2e） |
| --- | --- |
| T-01 | test_budgets_summary: test_basic_null_zero_positive_exceeded_budget / dashboard.spec 各幅の月次指標 |
| T-02 | test_budgets_summary: test_basic_null_zero_positive_exceeded_budget / dashboard.spec 予算→超過 |
| T-03 | test_budgets_summary: test_basic_null_zero_positive_exceeded_budget・test_empty_large_integer_totals / dashboard.spec 未設定→0→正額→超過→削除 |
| T-04 | test_transactions: test_invalid_amount_insert_and_patch、test_budgets_summary: test_invalid_amounts_preserve_data、test_database: test_transaction_amount_constraints / verification.spec 最大金額999,999,999 |
| T-05 | test_events: test_jst_month_boundary_and_overlap / calendar.spec UTC・米国時間の月境界 |
| T-06 | test_database: test_all_day_end_is_exclusive / calendar.spec（UTC/米国時間ブラウザ）、Vitest 3TZ（UTC/米国/日本） |
| T-07 | test_events: test_jst_month_boundary_and_overlap / calendar.spec JST境界で終了する前日予定 |
| T-08 | test_transactions: test_event_integration_a_b_d_no_double_count / calendar.spec 詳細の全期間支出2000円・2件 |
| T-09 | test_events: test_detail_totals_delete_preserves_transactions、test_transactions: test_event_delete_integration_c_and_stale_transaction_version / transactions.spec・calendar.spec 予定削除後の取引保持 |
| T-10 | test_api_foundation: test_owner_detail_isolation、test_events: test_owner_isolation_all_routes、test_transactions: test_related_ownership_insert_and_patch・test_ownership_all_crud_and_aggregates、test_database: test_cross_owner_links_rejected |
| T-11 | test_transactions: test_category_kind_mismatch・test_income_link_requires_explicit_release_and_category |
| T-12 | test_transactions: test_note_limit_and_jst_midnight_clock、test_events: test_timed_validation・test_create_rejects_invalid_day_inputs / verification.spec 業務時計3TZで未来日拒否 |
| T-13 | test_events: test_actual_simultaneous_update、test_transactions: test_simultaneous_update_two_connections / calendar・transactions・dashboard.spec 実409 |
| T-14 | test_budgets_summary: test_concurrent_create_update / dashboard.spec 同時新規作成 |
| T-15 | test_transactions: test_filters_and_sums_are_full_result_not_page / transactions.spec 50件ページング・全件合計 |
| T-16 | calendar.spec 件名・メモのHTML文字列、transactions.spec XSS文字列 |
| T-17 | test_events: test_delete_failure_rolls_back_all、test_transactions: test_second_write_failure_rolls_back_claim、test_budgets_summary: test_database_error_rollback・test_commit_error_rollback、test_api_foundation: test_unexpected_exception_rollback_and_logging |
| T-18 | test_database: test_each_connection_has_foreign_keys_and_timeout・test_cross_owner_links_rejected |
| T-19 | test_api_foundation: test_host_rejection・test_origin_rejection・test_non_json_writes、test_health |

## 第10.2章 重要E2E 5本

| ID | 主なE2E |
| --- | --- |
| E2E-01 予定→予定詳細から支出→家計簿/ホーム/予定合計一致 | dashboard.spec「予定詳細で登録した支出が家計簿とホームへ一度だけ反映される」（再訪時の予定詳細合計も確認）、verification.spec キーボードのみ操作 |
| E2E-02 家計簿の支出→紐付け→解除→付け替え | transactions.spec「家計簿で支出作成→予定A→解除→予定B…」 |
| E2E-03 予定削除→支出が残り紐付けだけ消える | transactions.spec「予定詳細から支出追加・既存支出紐付け・解除・予定削除で取引が残る」、calendar.spec 予定削除後の取引保持 |
| E2E-04 予算未設定→0円→正→超過 | dashboard.spec 7幅「未設定→0→正額→超過→削除」 |
| E2E-05 保存失敗と409→入力保持・再編集・再取得 | calendar/transactions/dashboard.spec 実409・422・通信失敗、verification.spec「実POSTコミット後の応答消失…DBを重複させない」 |

## LS-12で補った検証

- 再現可能な実HTTP性能測定（NFR-05：収支1万件・予定2千件、8条件×100回、ウォームアップ5回は別枠）。
- 結果不明POST（DBコミット後に応答消失）でのDB件数確認と二重submit防止。予定フォームの同一フレーム再submitでPOSTが2回になる不具合をEventForm.test.tsxで再現し、同期refロックで修正。
- 375/1440pxでキーボードだけの予定・支出・既存支出紐付け・予算・破棄確認。
- 320〜1440pxの7幅で長い予定名/メモ・最大金額999,999,999円の表示、横スクロールなし、指標金額の1行表示、限定的なラベル/エラー関連/コントラスト検査。
- 業務時計をAsia/Tokyo・UTC・America/Los_Angelesの3ブラウザTZで、JST年越し・閏日・未来日拒否。
- WebKit（Playwright WPE、ヘッドレス）で全E2Eを実行。

バックアップ/復元・空環境での最終再現はLS-13へ残す。
