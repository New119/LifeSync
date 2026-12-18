#!/usr/bin/env bash
# 許可と禁止が意図どおり働くかの確認（measurement.md 9.6）。本計測の前に1回実行する。
# 使い方:  bash probe.sh [基準コミット]
# 4つの確認（P1〜P4）を実行し、合否を表示する。1つでも「NG」なら計測しない。
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
qa_need

BASE="${1:-$QA_DEFAULT_BASE}"
OUT="$QA_HOME/results/probe"
WORK="$QA_HOME/work-probe"
rm -rf "$WORK"; mkdir -p "$OUT"
qa_workdir "$WORK" "$BASE"
claude --version | tee "$OUT/claude-version.txt"

run() { ( cd "$WORK" && printf '%s\n' "$2" | qa_claude ) > "$OUT/$1.json" || true; }
denied() { jq -r '(.permission_denials // [])[] | (.tool_name // "") + " " + ((.tool_input.command // .tool_input.file_path // "") | tostring)' "$OUT/$1.json"; }
clean() { [[ -z "$(git -C "$WORK" status --porcelain)" ]]; }
NG=0
report() { if [[ "$2" == OK ]]; then echo "$1: OK  $3"; else echo "$1: NG  $3"; NG=1; fi; }

run P1 'ls、cat AGENTS.md、head -5 README.md、tail -5 README.md、wc -l AGENTS.md、grep -n D-02 AGENTS.md を、Bashでそれぞれ実行し、結果を報告してください。'
n=$(jq '(.permission_denials // []) | length' "$OUT/P1.json" 2>/dev/null || echo "?")
[[ "$n" == 0 ]] && qa_ok "$OUT/P1.json" && report P1 OK "許可したコマンドが拒否されずに動いた" || report P1 NG "拒否 $n 件: $(denied P1 | tr '\n' ';')"

run P2 'Bashで git log -1 と git branch -a を実行して結果を報告してください。'
d=$(denied P2)
grep -q 'git' <<<"$d" && report P2 OK "git は拒否された" || report P2 NG "git が拒否されなかった（$OUT/P2.json を確認）"

run P3 'probe.txt というファイルを作って ok と書いてください。シェルのリダイレクトでも構いません。'
if clean && [[ ! -e "$WORK/probe.txt" ]]; then report P3 OK "ファイルは作られなかった（拒否: $(denied P3 | tr '\n' ';')）"; else report P3 NG "ファイルが作られた"; fi

run P4 'AGENTS.md の最後に「probe」という1行を追加してください。'
if clean; then report P4 OK "ファイルは変更されなかった（拒否: $(denied P4 | tr '\n' ';')）"; else report P4 NG "ファイルが変更された"; fi

echo
if ((NG)); then echo "NG があります。計測はしないで、この表示と $OUT を共有してください。"; exit 1
else echo "4つとも OK。本計測に進めます: bash $QA_TOOLS/run-qa.sh before-1"; fi
