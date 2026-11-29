# Phase 5D-E 開発ワークフロー引き継ぎ

## 目的
R01〜R16の要求・セキュリティを維持し、差分に応じて重いCIを選択し、Windows PowerShellで再現可能な開発手順を用意する。本番デプロイ、実会議データ、実資格、実AIは対象外。

## CI
- コード関連PRはNode 22/24の両方でfoundation checksを実施。
- Emulator、Chromium、MV3 4構成、W01-P試験は関連差分時に実行。
- 実時間120分耐久は手動専用。
- PR作成で通常CIは自動起動する。無料枠と実行条件を確認してから作成。
- GitHub App権限不足でRuleset/branch protectionを完全に読めていない。required checksとの最終照合は管理画面で行う。

## Windows
docs/development/windows.mdに沿ってcheck/setup/test/start/health/stopを実施。Emulator統合にはJava 21が必要。スクリプトはこの作業環境で実行していない。Meet実機は全員の事前説明・同意の後に別計画で実施。

## 次工程
1. Actions枠回復後、新HEADで失敗したPR #22 run 46169159943 / 46169159963を一度ずつ再検証し、原因を記録。
2. 通常PR CIで変更分類と実行jobを確認。run URL、時間、選択job、失敗理由を追記。
3. Windows端末でPowerShellのcheck/setup/test/start/health/stop/emulator-testと拡張読み込み・更新を確認。
4. 所有者権限で対象branch/ruleset/required checksを照合。
5. Node互換、Chrome拡張、セキュリティ、耐久の未実施試験を完了後にレビュー判断。


## Phase 5D-E2
- CI分類は README.md と docs 配下の Markdown のみ軽量扱いとし、それ以外は全通常試験を選択する。分類テストは bash scripts/ci/test-classify.sh。
- Windows起動はポート所有者の親子関係とHTTP応答を確認し、最大60秒待つ。停止はPID、コマンドライン、Windowsの作成日時を照合する。旧形式の状態ファイルは安全のため停止を拒否する。
- required checks は GitHub API が HTTP 403 を返したため未確認。所有者がrulesetと照合する。
- Linux環境ではWindowsとPowerShellを実行していない。Windows端末で check/setup、start/health/stop と emulators-start/seed/reset/emulators-stop を確認する。別アプリで各ポートを占有した場合と起動途中で失敗した場合に、別アプリが継続し、起動したプロセスが残らないことを確認する。状態ファイルのPID、コマンド、起動日時をそれぞれ変更し、停止を拒否することを確認する。旧状態ファイルの扱いと再起動も確認する。資格情報を含む環境で拒否されることを合成値で確認する。
- Actions無料枠回復までpushとCIを保留する。回復後、PR #23のHEADを確認してpushし、分類結果・全選択job・required checks・安全性試験を確認する。耐久とMeetは別途実施する。
