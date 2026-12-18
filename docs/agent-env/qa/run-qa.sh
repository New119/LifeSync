#!/usr/bin/env bash
# 読み取り問題8問を、1問ずつ新しいセッションで実行して保存する（WSL の Ubuntu 用）。
# 使い方:  bash run-qa.sh <組の名前> [基準コミット]
#   例:    bash run-qa.sh before-1
# 途中で止まっても、同じコマンドをもう一度実行すれば、終わっていない問から再開する。
# 結果:    ~/lifesync-qa/results/<組>/Q1.json …、summary.tsv
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
qa_need

SET="${1:?組の名前を指定してください（例: before-1）}"
BASE="${2:-$QA_DEFAULT_BASE}"
OUT="$QA_HOME/results/$SET"
WORK="$QA_HOME/work-$SET"
mkdir -p "$OUT"

# Claude Code のバージョンは組の中で同じにする
VERSION="$(claude --version)"
if [[ -f "$OUT/claude-version.txt" ]] && [[ "$(cat "$OUT/claude-version.txt")" != "$VERSION" ]]; then
  echo "この組の途中で Claude Code のバージョンが変わりました（$(cat "$OUT/claude-version.txt") → $VERSION）。組をやり直してください。" >&2
  exit 1
fi
echo "$VERSION" > "$OUT/claude-version.txt"
echo "$BASE" > "$OUT/base-commit.txt"

qa_workdir "$WORK" "$BASE"
PREAMBLE="$(cat "$QA_TOOLS/preamble.txt")"

while IFS=$'\t' read -r ID QUESTION; do
  [[ -z "$ID" ]] && continue
  if qa_ok "$OUT/$ID.json"; then echo "$ID: 済み（飛ばす）"; continue; fi
  if [[ -f "$OUT/$ID.json" ]]; then mv "$OUT/$ID.json" "$OUT/$ID.failed-$(date +%s).json"; fi
  echo "$ID: 実行中…"
  TMP="$OUT/$ID.json.part"
  START=$(date +%s)
  ( cd "$WORK" && printf '%s%s\n' "$PREAMBLE" "$QUESTION" | qa_claude --json-schema "$QA_SCHEMA" ) > "$TMP" || true
  echo $(( $(date +%s) - START )) > "$OUT/$ID.elapsed-sec.txt"
  if [[ -n "$(git -C "$WORK" status --porcelain)" ]]; then
    mv "$TMP" "$OUT/$ID.invalid-changed-files.json"
    echo "$ID: 作業フォルダが変わりました（無効）。$WORK を消してから、もう一度実行してください。" >&2
    exit 1
  fi
  mv "$TMP" "$OUT/$ID.json"
  if qa_ok "$OUT/$ID.json"; then echo "$ID: 完了"; else
    echo "$ID: エラーで終わりました（次の実行でやり直します）: $(jq -r '.result // "JSONなし"' "$OUT/$ID.json" 2>/dev/null | head -c 300)" >&2
    exit 1
  fi
done < "$QA_TOOLS/questions.tsv"

# 問ごとの集計（modelUsage を全モデル分合計。値がなければ「不明」）
{
  printf 'id\tinput_total\tinput\tcache_creation\tcache_read\toutput\tnum_turns\ttotal_cost_usd\tpermission_denials\tmodels\tanswer\tsources\n'
  while IFS=$'\t' read -r ID _; do
    jq -r --arg id "$ID" '
      def s(f): ([.modelUsage[]? | f] | if length == 0 then "不明" else add end);
      [ $id,
        (if (.modelUsage // {}) == {} then "不明" else (s(.inputTokens) + s(.cacheCreationInputTokens) + s(.cacheReadInputTokens)) end),
        s(.inputTokens), s(.cacheCreationInputTokens), s(.cacheReadInputTokens), s(.outputTokens),
        (.num_turns // "不明"), (.total_cost_usd // "不明"), ((.permission_denials // []) | length),
        ((.modelUsage // {}) | keys | join(",")),
        ((.structured_output.answer // "（構造化出力なし）") | gsub("[\t\n]"; " ")),
        ((.structured_output.sources // []) | map(.file + "「" + .heading + "」") | join(" / ") | gsub("[\t\n]"; " "))
      ] | @tsv' "$OUT/$ID.json"
  done < "$QA_TOOLS/questions.tsv"
} > "$OUT/summary.tsv"

echo
echo "8問とも完了しました。集計: $OUT/summary.tsv"
{ column -t -s $'\t' "$OUT/summary.tsv" 2>/dev/null || cat "$OUT/summary.tsv"; } | cut -c1-200
awk -F'\t' 'NR>1 && $10 !~ /claude-sonnet-5-5/ {print "警告: " $1 " で指定と違うモデル: " $10}' "$OUT/summary.tsv"
awk -F'\t' 'NR>1 && $9 > 0 {print "警告: " $1 " で拒否された操作が " $9 " 件（" "'"$OUT"'/" $1 ".json の permission_denials を確認）"}' "$OUT/summary.tsv"
