# 読み取り問題の計測で共通に使う設定（run-qa.sh と probe.sh から読み込む）。
# 手順は docs/agent-env/measurement.md 9章。
set -euo pipefail

QA_TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
QA_HOME="${LIFESYNC_QA_HOME:-$HOME/lifesync-qa}"   # 結果と作業フォルダの置き場所（リポジトリの外）
QA_REPO="${LIFESYNC_QA_REPO:-https://github.com/New119/LifeSync.git}"
# 再構成前の基準コミット（PR #69 マージ後の main）。再構成後は引数で別のコミットを渡す。
QA_DEFAULT_BASE="92e707f307f90567b40330db733b2182e27fc5b0"
QA_MODEL="claude-sonnet-5-5"
QA_EFFORT="medium"

# 許可：Read・Grep・Glob と、シェルの grep・ls・cat・head・tail・wc だけ。
# 禁止：git（別ブランチの内容が見えるため）、ファイルの編集・作成。
QA_ALLOW=('Bash(grep *)' 'Bash(ls)' 'Bash(ls *)' 'Bash(cat *)' 'Bash(head *)' 'Bash(tail *)' 'Bash(wc *)')
QA_DENY=('Bash(git)' 'Bash(git *)' 'Edit' 'Write' 'NotebookEdit')
QA_SCHEMA='{"type":"object","properties":{"answer":{"type":"string"},"sources":{"type":"array","minItems":1,"items":{"type":"object","properties":{"file":{"type":"string"},"heading":{"type":"string"}},"required":["file","heading"]}}},"required":["answer","sources"]}'

qa_need() {
  local missing=()
  for c in git jq claude; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
  if ((${#missing[@]})); then
    echo "必要なコマンドがありません: ${missing[*]}" >&2
    echo "  jq は: sudo apt-get update && sudo apt-get install -y jq" >&2
    echo "  claude は WSL の中に Claude Code を入れてサインインしてください（Windows 側の claude は使いません）" >&2
    exit 1
  fi
}

# 基準コミットのきれいな作業フォルダを用意する（あれば再利用し、コミットと状態を確かめる）。
qa_workdir() {
  local dir="$1" base="$2"
  if [[ ! -d "$dir/.git" ]]; then
    git clone --quiet "$QA_REPO" "$dir"
    git -C "$dir" checkout --quiet --detach "$base"
  fi
  local head; head="$(git -C "$dir" rev-parse HEAD)"
  if [[ "$head" != "$base"* ]]; then
    echo "作業フォルダ $dir のコミット ($head) が基準 ($base) と違います。フォルダを消してやり直してください。" >&2
    exit 1
  fi
  if [[ -n "$(git -C "$dir" status --porcelain)" ]]; then
    echo "作業フォルダ $dir に変更があります。この組は無効です。フォルダを消してやり直してください。" >&2
    exit 1
  fi
}

# 1回分の claude -p。標準入力のプロンプトを渡し、JSON を標準出力へ。
qa_claude() {
  CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 claude -p \
    --model "$QA_MODEL" --effort "$QA_EFFORT" \
    --setting-sources project --settings '{"autoMemoryEnabled": false}' \
    --tools Read Grep Glob Bash \
    --allowedTools "${QA_ALLOW[@]}" \
    --disallowedTools "${QA_DENY[@]}" \
    --permission-mode dontAsk --permission-prompts none \
    --no-session-persistence \
    "$@" --output-format json
}

# 結果の JSON が「正常に終わった1回」かどうか。
qa_ok() { [[ -s "$1" ]] && jq -e '.type == "result" and (.is_error | not)' "$1" >/dev/null 2>&1; }
