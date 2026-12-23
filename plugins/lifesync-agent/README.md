# lifesync-agent

LifeSyncのIssueに着手する前に、作業前チェックリストを作るClaude Codeプラグインです。計画専用のskill `lifesync-issue-start` を含みます。読む資料は対象リポジトリの `AGENTS.md` の索引で決め、承認されるまでコードを変更しません。

## 読み込み方

リポジトリのルートで実行します。

```sh
claude --plugin-dir ./plugins/lifesync-agent
```

## 実行

```text
/lifesync-agent:lifesync-issue-start <Issue番号または作業内容>
```

## 検証

```sh
claude plugin validate ./plugins/lifesync-agent
```
