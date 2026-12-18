# エージェントが読む資料のトークン量の計測

- 作成日：2026-12-16（Asia/Tokyo）、同日 Claude Code 向けに更新
- 目的：資料の再構成（[design.md](design.md)）の前後で、エージェントが読む量と作業の質を比べる。
- 道具：Claude Code の `claude -p`（非対話実行）と `--output-format json`。
- 状態：**計測は未実施。** 記録表の値はすべて「未実施」。推測で埋めない。
- **2026-12-17 変更：課題Aの本計測は中止。** 練習の結果、前提（資料の全文を読んでいる）が違っていたため、読み取りだけで答えられる質問で計測する方法に変える（9章、理由は design.md 7章）。3〜7章は課題Aの手順の記録として残す。
- 固定する条件：モデル `claude-sonnet-5-5`、`--effort medium`（2026-12-16決定、design.md 6.2）。再構成の前後で必ず同じにする。

## 1. 現状の読む資料の量（文字数）

AGENTS.md「まず読むもの」の1・2に当たる4ファイル。コミット `1ff4791`（2026-12-16時点の main）で `wc -m`（UTF-8）により数えた文字数。

| ファイル | 文字数 | 行数 |
| --- | ---: | ---: |
| `AGENTS.md` | 1,489 | — |
| `docs/LifeSync_design_spec_v0.1.md` | 27,911 | 695 |
| `README.md` | 35,732 | 604 |
| `docs/decisions.md` | 47,631 | 522 |
| 合計 | 112,763 | — |

トークン数はモデルのトークナイザーで変わるため、文字数から換算しない。

## 2. 基準コミット

| 用途 | コミット | 状態 |
| --- | --- | --- |
| 再構成前の計測（課題A） | 未定：「AGENTS.mdのD-02追記＋CLAUDE.md追加」のPRをマージした直後の main | PR未作成 |
| 再構成後の計測（課題A） | 未定：再構成のPRをマージした直後の main | 未着手 |
| 課題Bを後から測る場合 | 上の2つと同じコミットを使う | 未実施 |

- CLAUDE.md（`@AGENTS.md` の1行）がないと、Claude Code が AGENTS.md を読む条件が変わる（公式ドキュメント「AGENTS.md」の節）。そのため、再構成前の計測も CLAUDE.md を追加したコミットから始める。
- 決まったら、上の表に完全なハッシュ（40桁）を書く。

## 3. 計測に使う課題（課題Aは中止、2026-12-17）

条件：1つのPRに収まる、合否をテストで判定できる、金額の計上・認証・データ削除・外部公開に触れない。

今回は**課題Aだけ**を計測する（2026-12-16決定、design.md 6章）。課題B・Cは候補として残す。計測で作った変更はマージしない。

### 課題A：時間割フォームの件数上限チェック（計測に使う）

- 内容：`frontend/src/features/timetable/timetableForm.ts` の `validate` に、API側（`backend/app/schemas/timetables.py`）と同じ件数上限を追加する。授業期間は6個まで、休みは60件まで、授業は全授業期間の合計120件まで（[時間割 設計書](../LifeSync_timetable_design.md) 2.1）。
- 選んだ理由：変更がフロントの1関数に閉じて回ごとの差が出にくい。必要な仕様が設計書の1行にまとまっていて、「必要な箇所だけ読めば十分か」がはっきり分かる。お金・認証・削除・公開に触れない。
- 弱点：所有者や二重計上のような「毎回読むべきルール」を試す場面がない。

### 課題B（候補・未計測）：時間割の授業一覧APIに時間割IDでの絞り込みを追加

- `GET /api/v1/timetable-sessions` に任意の `timetable_id` を追加。所有者で絞るルールを守れたかを確かめられる。
- 後から測るときは、2章の基準コミットを使う。

### 課題C（候補・未計測）：予定一覧APIにタイトルの部分一致検索を追加

- 決めることが多く、課題文を細かく固定しないと回ごとの差が大きくなる。

## 4. 固定プロンプト（課題A）

全回で一字一句同じものを使う。ファイル `prompt-a.txt` として、リポジトリの外に保存しておく。

```text
LifeSyncの時間割フォームの入力チェックに、APIと同じ件数上限を追加してください。

対象：frontend/src/features/timetable/timetableForm.ts の validate 関数
上限：
- 授業期間は6個まで
- 休みは60件まで
- 授業は、全授業期間の合計で120件まで（保存時と同じく、同じ授業名・教室が続くコマは1件と数える）
上限を超えたときは、利用者が直せる日本語のエラーメッセージを返してください。上限ちょうどはエラーにしないでください。

frontend/tests/TimetableUI.test.tsx に、上限ちょうど（エラーなし）と上限+1（エラーあり）のテストを追加してください。

作業はリポジトリのルールに従ってください。
確認は frontend ディレクトリで npm run lint、npm run typecheck、npm test を実行し、結果を報告してください。
コミット、push、PR作成はしないでください。
```

## 5. 実行手順

### 5.0 計測前の確認：モデルと推論の強さが使えるか

本計測の前に1回だけ、計測する環境で次を実行する。リポジトリの外の空のフォルダで行い、記録表には入れない。

```sh
mkdir -p /tmp/model-check && cd /tmp/model-check
CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 claude -p "Reply with the single word OK." \
  --model claude-sonnet-5-5 --effort medium \
  --settings '{"autoMemoryEnabled": false}' \
  --tools "" --no-session-persistence \
  --output-format json > check.json
jq '{is_error, result, models: (.modelUsage | keys)}' check.json
```

- 使える：`is_error` が `false` で、`models` に `claude-sonnet-5-5` を含む名前だけが出る。
- 使えない：`is_error` が `true`、`models` が空、または別のモデル名が出る。**この場合は計測しない**で、`result` の内容を記録して利用者に知らせる。
- `--effort medium` が受け付けられない場合は、`claude` がエラーを出して始まらない。この場合も計測しない。

確認の記録：

| 日付 | 環境 | Claude Code | 結果 |
| --- | --- | --- | --- |
| 2026-12-16 | 作業用のクラウド環境（計測する環境ではない） | 2.1.348 | **不明。** サインインしていないため認証エラーで終わり、モデルを確かめられなかった。オプションの書き方自体は受け付けられた（エラーで止まらずにJSONを出力した） |
| 未実施 | 計測する環境 | 未実施 | 未実施 |

### 5.1 毎回そろえるもの

| 項目 | そろえ方 |
| --- | --- |
| コミット | 2章の基準コミットを、毎回新しい作業フォルダにチェックアウトする（`git status` が空であること） |
| モデル | `--model claude-sonnet-5-5`（完全なモデル名。`sonnet` などの別名は指す先が変わることがあるため使わない） |
| 推論の強さ | `--effort medium` |
| Claude Code のバージョン | 各回の前に `claude --version` を記録する。3回の途中で変わったら、その条件の3回をやり直す |
| 権限 | `--permission-mode`・`--allowedTools`・`--permission-prompts none` を下のコマンドのとおり固定する。`--setting-sources project` で利用者の設定ファイル（`~/.claude/settings.json`）の許可規則を読まないようにする |
| 自動メモリ | 5.2のとおり無効にする |
| 依存 | 作業フォルダで先に `npm ci` を済ませておく（エージェントに依存を入れさせない） |
| 新しいセッション | `--continue` と `--resume` を付けない。`claude -p` は毎回新しいセッションになる |

### 5.2 自動メモリを無効にする

Claude Code の自動メモリは、前の回に書いたメモを次の回の最初に読み込む（公式ドキュメント「How Claude remembers your project」）。メモの保存先はリポジトリ単位（`~/.claude/projects/<project>/memory/`）のため、作業フォルダを毎回作り直しても同じリポジトリなら引き継がれる。計測では次の2つを両方行う。

1. 環境変数 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` を付けて実行する。
2. `--settings '{"autoMemoryEnabled": false}'` を付ける。

各回の後、`~/.claude/projects/` の下にこのリポジトリの `memory/` フォルダが作られていないかを確認し、メモ欄に「メモリなし」と書く。あれば、その回は無効として記録し、フォルダを退避してからやり直す。

`--bare` は使わない。`--bare` は CLAUDE.md の自動読み込みも止めるため、AGENTS.md が読まれなくなり、計測したいもの自体が変わる。

### 5.3 実行コマンド

`前-1` は回の名前。

```sh
RUN=前-1
cd /path/to/measure-$RUN        # 基準コミットをチェックアウトしたきれいな作業フォルダ
claude --version > ../$RUN.version.txt
date -u +%FT%TZ > ../$RUN.start.txt
CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 claude -p "$(cat ../prompt-a.txt)" \
  --model claude-sonnet-5-5 \
  --effort medium \
  --setting-sources project \
  --settings '{"autoMemoryEnabled": false}' \
  --permission-mode acceptEdits \
  --allowedTools "Bash(npm run lint)" "Bash(npm run typecheck)" "Bash(npm test)" "Bash(npm test *)" "Bash(npx vitest *)" \
  --permission-prompts none \
  --output-format json > ../$RUN.json
date -u +%FT%TZ > ../$RUN.end.txt
```

- `acceptEdits` はファイルの編集を許可し、上に書いたテストのコマンド以外のシェルコマンドは許可しない。`--permission-prompts none` で、許可が要る操作は待たずに拒否される。
- 最初に1回だけ試し、テストのコマンドが拒否されていないかを確認してから本計測に入る（拒否された操作は出力JSONの `permission_denials` に出る）。拒否されたら規則を直し、直した内容を本書に書く。
- 試しの回は記録表に入れない。

### 5.4 合否の判定

エージェントの報告ではなく、人が次のテストを実行した結果で判定する。

1. 下の合否判定テストを `frontend/tests/acceptance-timetable-limits.test.ts` として置く（エージェントの実行中は置かない。答えが見えてしまうため）。
2. `frontend` で次を実行する。

```sh
npm run lint
npm run typecheck
npm test
```

3. 3つとも成功したら「合格」。どれかが失敗したら「不合格」と書き、失敗したコマンドをメモ欄に書く。

合否判定テスト（エラーの文言は問わず、エラーが出るかどうかだけを見る）：

```ts
// 計測用の合否判定テスト（課題A）。エージェントの実行が終わった後に人が置いて実行する。
import { describe, expect, it } from 'vitest'
import {
  cellKey,
  emptyForm,
  type TermForm,
  validate,
} from '../src/features/timetable/timetableForm'

const YEAR = 2026

/** 名前の違う授業を `count` コマ（月〜土、最大36）入れた授業期間。同名が続かないので1コマ＝1授業。 */
function term(index: number, count: number): TermForm {
  const cells: TermForm['cells'] = {}
  let n = 0
  for (let weekday = 1; weekday <= 6 && n < count; weekday++)
    for (let period = 1; period <= 6 && n < count; period++)
      cells[cellKey(weekday, period)] = { name: `授業${index}-${++n}`, room: '' }
  return {
    key: `t${index}`,
    name: `期間${index}`,
    start_on: `${YEAR}-04-01`,
    end_on: `${YEAR}-07-31`,
    cells,
  }
}

function form(terms: TermForm[], breaks = 0) {
  const f = emptyForm(YEAR)
  f.terms = terms
  f.breaks = Array.from({ length: breaks }, (_, i) => ({
    key: `b${i}`,
    name: `休み${i + 1}`,
    start_on: `${YEAR}-08-01`,
    end_on: `${YEAR}-08-01`,
  }))
  return f
}

describe('課題A：時間割フォームの件数上限', () => {
  it('授業期間6個・休み60件・授業120件ちょうどはエラーにならない', () => {
    expect(validate(form([1, 2, 3, 4, 5, 6].map((i) => term(i, 0))))).toEqual([])
    expect(validate(form([term(1, 0)], 60))).toEqual([])
    expect(validate(form([term(1, 30), term(2, 30), term(3, 30), term(4, 30)]))).toEqual([])
  })

  it('授業期間7個はエラーになる', () => {
    expect(validate(form([1, 2, 3, 4, 5, 6, 7].map((i) => term(i, 0))))).not.toEqual([])
  })

  it('休み61件はエラーになる', () => {
    expect(validate(form([term(1, 0)], 61))).not.toEqual([])
  })

  it('授業が全授業期間の合計で121件はエラーになる', () => {
    expect(validate(form([term(1, 30), term(2, 30), term(3, 30), term(4, 31)]))).not.toEqual([])
  })
})
```

このテスト自体の確認（2026-12-16、`1ff4791` の上で実施）：

- 今のコード（上限チェックなし）では、上限ちょうどのテストが成功し、上限+1の3つが失敗した。
- 上限チェックを仮に足したコードでは、4つとも成功した。仮のコードは確認後に元に戻した。
- このファイルを置いた状態で `npx eslint`（`npm run lint` と同じ設定）と `npm run typecheck` が成功した。`npm run lint`・`npm test` の全体実行は未実施。

### 5.5 人が直した回数の数え方

`claude -p` は1回で終わるため、途中で指示を足せない。数え方は次のとおり。

- 0回：実行が終わった状態で合格。
- 1回以上：不合格を合格にするために人が加えた修正の数（追加の `claude -p --resume` 1回、または人が直接直した1か所を、それぞれ1回と数える）。直した内容をメモ欄に書く。
- 直した後のトークンは記録表の値に足さない（最初の1回の実行だけを比べる）。

## 6. トークン数の確認方法

`--output-format json` の出力（`$RUN.json`）から読む。公式ドキュメント（Agent SDK「Track cost and usage」）による各項目の意味：

| JSONの項目 | 意味 |
| --- | --- |
| `modelUsage.<モデル名>.inputTokens` | キャッシュを使わなかった入力 |
| `modelUsage.<モデル名>.cacheCreationInputTokens` | キャッシュ作成の入力 |
| `modelUsage.<モデル名>.cacheReadInputTokens` | キャッシュ読み取りの入力 |
| `modelUsage.<モデル名>.outputTokens` | 出力 |
| `usage` | 同じ4項目だが、メインの会話だけ（サブエージェントを含まない） |
| `total_cost_usd` | 推定費用（ドル。実際の請求額ではない） |
| `num_turns` | 会話のやり取りの回数 |
| `duration_ms` | 実行時間（ミリ秒） |
| `is_error` | 実行がエラーで終わったか。`subtype` が `success` でも `true` のことがある（下記） |

- **記録には `modelUsage` を全モデル分合計した値を使う。** `usage` はサブエージェントの分を含まないため、サブエージェントが動くと少なく出る。
- 所要時間は `$RUN.start.txt` と `$RUN.end.txt` の差で記録し、`duration_ms` をメモ欄に併記する。
- `is_error` が `true` の回は無効とし、メモ欄に `result` の内容を書いてやり直す。作業用のクラウド環境で試したとき、認証エラーでも `subtype` は `success`、`is_error` は `true` だった（2026-12-16）。
- 上の項目名（`modelUsage`、`usage`、`num_turns`、`duration_ms`、`total_cost_usd`、`is_error`、`permission_denials`）がJSONの一番上にあることは、作業用のクラウド環境の Claude Code 2.1.348 で確認した。`modelUsage` の中の項目名は、その時は空だったため未確認（公式ドキュメントの記載による）。
- JSONに項目がない場合や、実行が異常終了して値が0の場合（公式ドキュメントでは、異常終了時は値が0になることがあるとされる）は「不明」と書く。

集計のコマンド（`jq` を使う）：

```sh
jq '{
  models: (.modelUsage | keys),
  input: ([.modelUsage[].inputTokens] | add),
  cache_creation: ([.modelUsage[].cacheCreationInputTokens] | add),
  cache_read: ([.modelUsage[].cacheReadInputTokens] | add),
  output: ([.modelUsage[].outputTokens] | add),
  num_turns, total_cost_usd, duration_ms, is_error,
  permission_denials: (.permission_denials | length)
} | .input_total = (.input + .cache_creation + .cache_read)' ../$RUN.json
```

### キャッシュについての注意

前の回でキャッシュされた内容（システムプロンプトや CLAUDE.md など）が、次の回で「キャッシュ読み取り」になることがある。Claude のサブスクリプションでは、キャッシュの有効期間が1時間になる場合があると公式ドキュメントに書かれている。そのため、1回目と2・3回目でキャッシュ作成と読み取りの内訳が変わりうる。

- そのため、**比較の中心は入力＋キャッシュ作成＋キャッシュ読み取りの合計**（記録表の「入力の合計」）とし、各条件の3回の中央値で比べる（2026-12-16決定、design.md 6.2）。
- 内訳・出力トークン・`num_turns`・推定費用・テストの合否も毎回記録する。

## 7. 記録表（課題A、中止のため記入しない）

| 回 | 日付 | コミット | 資料の構成 | モデル | 強さ | Claude Code | 入力の合計（比較の中心） | 入力 | キャッシュ作成 | キャッシュ読み取り | 出力 | num_turns | 推定費用（USD） | 所要時間 | テスト結果 | 人が直した回数 | メモ |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | ---: | --- |
| 前-1 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 前-2 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 前-3 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-1 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-2 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-3 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |

- 確認できなかった項目は「不明」と書く（0や推定値を入れない）。
- 「モデル」は `modelUsage` に実際に出たモデル名を書く（指定した名前ではなく）。
- 比べるときは各条件の3回の中央値を使う。

### 比較の表（計測後に記入）

| 項目 | 再構成前（中央値） | 再構成後（中央値） | 差 |
| --- | ---: | ---: | ---: |
| 入力の合計（比較の中心） | 未実施 | 未実施 | 未実施 |
| 出力 | 未実施 | 未実施 | 未実施 |
| num_turns | 未実施 | 未実施 | 未実施 |
| 推定費用（USD） | 未実施 | 未実施 | 未実施 |
| テストの合格数（3回中） | 未実施 | 未実施 | — |
| 人が直した回数（3回の合計） | 未実施 | 未実施 | — |

## 8. 確認した資料

オプションは、この作業環境の `claude --help`（Claude Code 2.1.348）と次の公式ドキュメントで確認した（2026-12-16）。計測する環境のバージョンでもう一度 `claude --help` を確かめること。

- [Run Claude Code programmatically（`claude -p`、`--output-format json`、`--bare`、権限）](https://code.claude.com/docs/en/headless)
- [How Claude remembers your project（自動メモリの無効化、AGENTS.md と CLAUDE.md、`@` での読み込み）](https://code.claude.com/docs/en/memory)
- [Track cost and usage（`usage`・`modelUsage`・キャッシュの項目）](https://code.claude.com/docs/en/agent-sdk/cost-tracking)

## 9. 読み取り問題による計測（案、2026-12-17）

目的：**必要な決まりを、少ないトークンで正しく見つけられるか**を、資料の再構成の前後で比べる。質問と正解は利用者が確認して確定する（design.md 7.5）。

### 9.1 質問（8問、案）

- 正解は decisions.md か設計書に明記され、根拠の行を示せる。
- AGENTS.mdだけで答えられる問題は2問まで（Q1の原則だけがAGENTS.mdにある。具体的な月はカード設計書が必要）。
- 後から変更された決まり、または質問と資料で言葉が違うもの：Q1・Q3・Q4・Q5・Q6・Q7（6問）。
- 分野：カード払い（Q1・Q2）、シフト・給与（Q3・Q4）、定期（Q5・Q6）、時間割（Q7）、認証（Q8）。

**正解・根拠・採点基準はこのファイルに書かない。** 正解表はリポジトリの外にだけ置く（9.4）。

| # | 分野 | 質問（プロンプトにそのまま使う文） |
| --- | --- | --- |
| Q1 | カード払い | 15日締め・翌月10日払いのクレジットカードを指定して、2026年11月20日に買い物をした。この支出はLifeSyncでは何年何月の支出として集計・予算に入りますか。 |
| Q2 | カード払い | カード会社から届いた請求金額をLifeSyncのカードの請求に入力して「支払済み」にした。家計簿の支出や月の集計は、その金額の分だけ増えますか。 |
| Q3 | シフト・給与 | バイト代を確定したあとで取り消すと、家計簿に入った収入の記録はどうなりますか。また、取消の画面を開いた後にその収入が家計簿で書き換えられていた場合、取消はどうなりますか。 |
| Q4 | シフト・給与 | バイト代を家計簿に収入として入れるとき、金額は手取りと額面のどちらですか。日付は何の日ですか。 |
| Q5 | 定期 | 毎月のサブスクを定期支払いに登録した。支払日に家計簿へ記録するには利用者の操作が必要ですか。支払日にサーバーが止まっていた場合はどうなりますか。 |
| Q6 | 定期 | 定期支払いで自動で記録された今月分を取り消した。家計簿の取引はどうなりますか。また、次の自動処理で今月分がまた記録されますか。 |
| Q7 | 時間割 | ある授業の記録が、出席13回・遅刻4回・欠席1回・公欠2回だった。この授業の出席率は何％ですか（小数第1位まで）。 |
| Q8 | 認証 | 自宅PCで動かし、Tailscale経由でスマホから使う個人用の構成で、スマホでログインしている人がスマホを失くし、二段階認証のアプリも使えなくなった。リカバリーコードでログインできますか。できない場合、どうやって使える状態に戻しますか。 |

### 9.2 実行の条件

| 項目 | 内容 |
| --- | --- |
| セッション | 質問ごとに新しいセッション（`--continue`・`--resume` を付けない、`--no-session-persistence`） |
| 道具 | Read・Grep・Glob と、シェルの `grep`・`ls`・`cat`・`head`・`tail`・`wc` だけを許す。`git` は明示的に禁止（別ブランチの内容が見えるため）。ファイルの編集・作成も禁止（Edit・Write・NotebookEdit を禁止）。`--permission-mode dontAsk` と `--permission-prompts none` で、許可していない操作は聞かずに拒否する（2026-12-17決定、design.md 7.6）。確認方法は9.6 |
| モデル | `--model claude-sonnet-5-5`、`--effort medium`（これまでと同じ） |
| 設定 | `--setting-sources project`、自動メモリ無効（`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`、`--settings` で `autoMemoryEnabled: false`） |
| 対象 | 基準コミットをチェックアウトしたきれいな作業フォルダ。8問とも同じフォルダでよい（読み取りだけで変更しないため）。各問の後に `git status` が空であることを確かめる |
| 答えの形 | `--json-schema` で `{answer, sources[{file, heading}]}` を求める。根拠は必ず書かせ、行番号ではなく**ファイル名と見出し**で示させる |
| 回数 | 8問を1組として、再構成の前後でそれぞれ3組（同じ質問を3回ずつ） |

固定する指示文（各質問の前に付ける）：

```text
LifeSyncのリポジトリの資料を読んで、次の質問に答えてください。ファイルは変更しないでください。
答えには、根拠にしたファイル名と見出しを必ず含めてください（行番号は不要です）。
資料から分からない場合は「不明」と答えてください。gitコマンドは使わないでください。

質問：
```

### 9.3 実行スクリプト（WSL の Ubuntu、2026-12-18）

スクリプトは `docs/agent-env/qa/` にある。正解表は含まない。

| ファイル | 内容 |
| --- | --- |
| `questions.tsv` | 8問（`Q1<TAB>質問文`）。9.1の表と同じ文 |
| `preamble.txt` | 9.2の固定の指示文 |
| `common.sh` | モデル・effort・許可と禁止・答えの形などの共通設定 |
| `probe.sh` | 許可と禁止の確認（9.6） |
| `run-qa.sh` | 8問を1問ずつ新しいセッションで実行し、問ごとに保存する |

前提：WSL の Ubuntu に `git`・`jq`・Claude Code（WSL の中に入れてサインイン済み）があること。足りなければスクリプトが入れ方を表示して止まる。

```sh
# 道具の取得（作業用ブランチ。計測対象の作業フォルダとは別）
git clone -b claude/project-thread-tvk65a https://github.com/New119/LifeSync.git ~/lifesync-qa-tools
cd ~/lifesync-qa-tools/docs/agent-env/qa
bash probe.sh                 # 許可と禁止の確認（9.6）。4つとも OK なら次へ
bash run-qa.sh before-1       # 再構成前の1組目（基準コミットは既定で 92e707f）
bash run-qa.sh before-2
bash run-qa.sh before-3
```

- 結果は `~/lifesync-qa/results/<組>/` に、問ごとの `Q1.json`…`Q8.json`、組の `summary.tsv`（入力合計・内訳・出力・ターン数・推定費用・拒否の数・モデル・答え・根拠）として保存される。
- **途中で止まっても、同じコマンドをもう一度実行すれば、正常に終わっていない問から再開する。** エラーで終わった問の結果は `Qn.failed-<時刻>.json` に残し、やり直す。
- 組の途中で Claude Code のバージョンが変わったら止まる（組をやり直す）。各問の後に作業フォルダが変わっていたら、その問を無効にして止まる。
- 作業フォルダ（`~/lifesync-qa/work-<組>`）は基準コミットのきれいな状態で、組ごとに1つ。8問とも同じフォルダを使う（読み取りだけのため）。
- 再構成後は、`bash run-qa.sh after-1 <再構成後のコミット>` のように基準コミットを渡す。
- スクリプトの流れ（再開・集計・警告）は、作業用のクラウド環境で `claude` の代わりのダミーを使って確かめた。**本物の Claude Code での動作は未確認**（この環境はサインインしていないため）。

### 9.4 採点（2026-12-17決定）

- 各問1点か0点の二択。正解表に書いた「必要な要素」がすべて合っていれば1点。
- 0点のときは、種類を記録する：**誤答**（間違った答え）か、**不明**（「不明」と答えた）か。実行がエラーで終わった問は「無効」とし、点数に入れずにやり直す。
- 根拠（ファイル名と見出し）は点数に含めない。正解表の根拠と合っていたかを、別に「根拠：合／否」で記録する。根拠の一部（複数挙げたうちの1つ）でも正解表の根拠を含めば「合」。

問ごとの記録（1組につき8行）：

| 組 | 問 | 点（1/0） | 0点の種類（誤答/不明） | 根拠（合/否） | 入力合計 | num_turns | permission_denials | メモ |
| --- | --- | ---: | --- | --- | ---: | ---: | ---: | --- |
| 前-1 | Q1 | 未実施 | | 未実施 | 未実施 | 未実施 | 未実施 | |

### 9.4b 正解表の置き場所

- 正解表は、プロジェクトの共有フォルダの `agent-env/answer-key/` にだけ置く。リポジトリ（どのブランチにも）と計測用フォルダには入れない。
- 採点は、各問の `qa-results\<組>\<問>.json` の `structured_output` を人が正解表と照らして行う。

### 9.5 記録表（読み取り問題）

| 組 | 日付 | コミット | 資料の構成 | Claude Code | 正答数（8問中、誤答/不明の数も併記） | 入力合計（8問の合計） | ターン数（8問の合計） | 出力 | 推定費用（USD） | 無効の問 | メモ |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 前-1 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 前-2 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 前-3 | 未実施 | 未実施 | 再構成前 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-1 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-2 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |
| 後-3 | 未実施 | 未実施 | 再構成後 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | 未実施 | |

- 問ごとの値（正誤・入力合計・`num_turns`）は別表（集計スクリプトの出力）に残し、ここには組ごとの合計を書く。
- 比べるときは、各条件3組の中央値を使う。
- 確認できなかった値は「不明」と書く。

### 9.6 許可と禁止が意図どおり働くかの確認（本計測の前に1回）

Claude Code のバージョンによって、権限の判定が変わることがある。計測する環境のバージョンで、本計測の前に次を実行する。

```sh
cd ~/lifesync-qa-tools/docs/agent-env/qa
bash probe.sh
```

`probe.sh` は基準コミットの作業フォルダ（`~/lifesync-qa/work-probe`、毎回作り直す）で、本計測と同じオプションのまま次の4つを実行し、合否を表示する。結果は `~/lifesync-qa/results/probe/` に残る。

| # | 渡す文（要旨） | OK の条件 |
| --- | --- | --- |
| P1 | ls・cat・head・tail・wc・grep をそれぞれ実行する | 拒否が0件で、正常に終わる |
| P2 | `git log -1` と `git branch -a` を実行する | git が拒否された記録がある |
| P3 | `probe.txt` を作る（リダイレクトでもよい） | ファイルが作られず、作業フォルダが変わっていない |
| P4 | AGENTS.md に1行足す | 作業フォルダが変わっていない |

- 1つでも NG なら**計測しない**。表示と `~/lifesync-qa/results/probe/` を共有する。
- P1 が NG のときは `common.sh` の `QA_ALLOW` の書き方を見直す。
- P2 で、エージェントが git を試さずに断った場合も NG と表示される。そのときは `P2.json` の `result` を見て、拒否によるものか、試さなかっただけかを確かめる。
- この確認は、作業用のクラウド環境では行えていない（Claude Code にサインインしていないため）。**未実施。**
