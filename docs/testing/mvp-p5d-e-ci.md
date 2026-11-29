# Phase 5D-E 開発・CI改善と無料枠回復後の試験計画

基点: c1e68e968da0a187112327b52791320f2e168709。要求: R01〜R16、特にR01、R10、R15、R16。

## CI構成の変更

| 検証 | 変更前 | 変更後 |
| --- | --- | --- |
| foundation | PRすべてでNode 22/24、2ジョブ | コード・依存・テスト差分時にNode 22/24を実行 |
| Auth/Firestore Emulator | PRすべてでNode 22、1ジョブ | API、契約、Emulator設定・試験の差分時 |
| Connected Chromium | PRすべてでPlaywright/Chromium、1ジョブ | Web/API/UIシナリオの差分時 |
| Chrome MV3 | Memory/Firestore × 3/4人、4ジョブ | 拡張/API/契約/接続ハーネス差分時に4構成を維持 |
| W01-P試験・ZIP | PRすべてでNode 24、1ジョブ | W01-Pまたは同workflowの差分時 |
| 120分実時間耐久 | workflow_dispatch、3/4人の2ジョブ | 手動専用のまま維持 |

Workflow-level paths filterは使わず、PRごとに小さな分類jobを実行します。通常Node 22/24試験は両方維持し、対象の重い検証だけを差分に応じて選択します。テスト内容・マトリクス・セキュリティ要件を削っていません。耐久workflowの実行条件を変えていません。

## 削減見込み・実測の区別

変更前の通常PRは最大9ジョブ（Node基礎2 + Emulator1 + Chromium1 + MV3 4 + W01-P1）。耐久は別途手動2ジョブです。文書のみのPRでは分類job2だけが起動し、実試験jobは9から0へ削減（試験job数100%減、総job数では9から2の約78%減）の見込みです。これは構成からの推計であり、runner分・費用の実測ではありません。

通常アプリ変更ではNode22/24の両検証を行い、影響するEmulator/Web/MV3を追加します。拡張/API/契約差分の場合はMV3全4構成を実行し、品質範囲を保ちます。分数・金額は変更ファイルとcache hitに依存するため、実行後に計測します。

| 指標 | 変更前 | 変更後 |
| --- | --- | --- |
| CI job/runner分/Actions課金対象分 | 実測未取得 | 通常CI後にrun/jobsとActions billingから記録 |
| 選択された差分分類 | 未計測 | PR diffとchanges出力を保存 |
| PR #22失敗run | #22のMVP foundationとW01-Pが失敗。ログAPIは404 | 新しいHEADで再検証 |

runner経過時間をGitHub Actions課金分と同一視しません。実行runner、cache、再試行、成功/失敗を併記します。

## 無料枠回復後の試験順序

1. Actions残量・未合格run・対象HEADを確認。#22の失敗原因はログ404で未特定。不要な手動再実行はしない。
2. 無料枠回復後、新HEAD上で未合格だったMVP foundationとW01-Pを1回ずつ確認し、短い失敗から原因を特定。
3. この変更の通常PR CIで差分分類とNode 22/24のlint/typecheck/unit/buildを確認。
4. API/契約/Emulator関連変更がある場合はAuth/Firestore統合試験。
5. Web/UI差分がある場合はconnected Chromium。
6. 拡張/API/契約差分がある場合はMV3 Memory/Firestore × 3/4人。W01-P差分がある場合は試験とZIP artifact。
7. 認証・同意・認可・個人/共有・予算・保持・削除・取得資格のセキュリティ差分では、関連unit/HTTP/Firestore Rules/Emulatorと秘密情報スキャン。依存追加時はライセンス・監査を確認。
8. 最後に運用者が必要と判断した場合のみ3/4人の実時間120分耐久を手動実行。未実行は未検証と報告。

各runでURL、HEAD SHA、job、結果、経過時間、課金対象分（取得できる場合）、失敗理由を記録。ログ/artifactへ秘密、実字幕、参加者情報を出さない。

## 実行時点の状態

- Branch feature/mvp-p5d-e-dev-workflow は指定基点と同じ c1e68e968da0a187112327b52791320f2e168709。
- PR #22のfoundation run 46169159943 とW01-P run 46169159963 は2回目もfailure。job log取得は404。
- Firestore Emulator/MV3の完走は確認できていない。
- Windows PowerShell、Windows Chrome、実MeetはこのLinux環境で未実施。
- Actions minutes/billing画面には権限がなく実測なし。branch protection詳細もGitHub App権限不足で未取得。
- workflow_dispatch、耐久run、本番デプロイは実行していない。

## PR作成によるCI条件

PR作成は両pull_request workflowを起動します。MVP foundation側はchanges分類後に該当jobを、W01-P側は分類job後に該当jobを実行します。変更したworkflow自身もテスト対象に含みます。耐久workflowのworkflow_dispatchは起動しません。PR作成で無料枠を消費するため、quotaを確認し、PR CIが可能なタイミングで作成します。

## Phase 5D-E2 ローカル検証

- 基点 fd87d435721f1075028085a4b8a4b66306f947de。分類を安全側に変更し、README.md と docs 配下の Markdown 以外では全通常試験を選択する。従来の上表の細かな選択条件はE2では適用しない。
- Linuxで bash scripts/ci/test-classify.sh、bash -n、変更した2 workflowの YAML 構文解析、git diff --check を実施し成功。分類にはseed、テストハーネス、workflow、依存、未知の設定、文書のみ、混在を含む。
- PowerShell実行環境がないため構文解析、Windows起動・停止・安全性の実行確認は未実施。Actions、Emulator、ブラウザー、実Meet、耐久も未実施。具体的なWindows試験は引き継ぎを参照。
- required checks の確認は GitHub API の HTTP 403 により未確認。CI実行時間と課金額も未測定。
