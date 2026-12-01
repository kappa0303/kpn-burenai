# P12 ブラウザデモ

状態: 静的デモ実装済み。Firebase Hostingへの公開は未実施。

## ローカル確認

```sh
npm ci --ignore-scripts
npm run build:demo
```

生成先は `apps/web/dist-demo/`。`index.html` を静的サーバーで配信して操作する。通常のReact/Vite開発入口、API開発サーバー、Emulatorは起動しない。

デモURLはサイトのルート `/`。Firebase Hosting設定は `firebase.json` の `hosting.public` のみを静的成果物へ向け、Hosting rewriteを設定しない。出力HTMLには `connect-src 'none'` のCSPがあり、通信先を持たない。合成字幕、Mock AI結果、会議状態、議題、チャットはタブ内だけで扱う。

## Hosting公開時の最小手順

1. Firebaseコンソールで既存のFirebase projectがSpark無料プランであること、Hostingを有効にできること、月500円要件に反しないことを所有者が確認する。プロジェクト作成、Billing変更はこの実装の範囲外。
2. 作業者の端末で `firebase login` を行い、対象projectを `firebase use --add` で選択する（`.firebaserc` は秘密情報ではないproject aliasだが、この変更では生成・コミットしない）。
3. `npm ci --ignore-scripts && npm run build:demo` を実行。
4. `firebase deploy --only hosting` を実行。Firestore、Auth、Rules、Indexesはこのコマンドの対象にしない。Hostingの無料枠を超えた場合に課金可能なBilling構成へ変更しない。
5. 公開URLで開始/一時停止/再開/終了、タブ内チャットと議事録を確認し、ブラウザ開発者ツールで通信が発生していないことを確認する。

Firebase Hostingは静的ファイルをSpark無料枠で配信できる ([料金プラン](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)、[Hosting quota/料金](https://firebase.google.com/docs/hosting/usage-quotas-pricing)、2026-12-01確認)。無料枠超過時の継続利用は課金の可能性があるため、今回の手順はBilling設定変更を含めない。今回の作業ではFirebase projectの選択・作成、デプロイ、Hosting URLの発行をしていない。

## 動作範囲と限界

- 既存の `Meeting` UIと既存Mock AIを再利用する。
- 固定合成字幕と話者、タイムライン、議題状態、支援ボタン、選択した合成質問による個人/共有チャット、決定事項・ToDo、議事録を表示する。議題・結論も固定候補から選択する。自由入力は無効。
- 会議状態はローカルで切替可能。個人/共有チャット・議題・Mock回答もメモリ上だけで模擬する。
- モバイルでは既存の下部画面ナビ、広い画面では既存の2ペインUIを使う。
- 外部AI、API、認証、DB、Meet接続、実字幕取込、複数人同期、永続保存、資料投稿は未対応。
- デモは認証/認可、同意、個人情報分離、費用制御、削除/保持の検証にならない。合成データ以外を入力しない。

## P13-B 公開前確認（2026-12-01）

Chromium headlessの1440×900、390×900で、開始・一時停止・再開・終了、4件の字幕、議題追加・状態と結論の変更、全10支援、個人/共有チャット各2回、議事録、再読込初期化を操作した。両幅で横方向のはみ出しなし。タイムラインに決定・保留・未解決・タスク候補を表示。デモの入力制限で空になったチャットを再送できず議題も追加できない問題を固定候補の選択で修正。Mockに保存機能がない議事録編集ボタンをデモでは表示しない。通常モードの入力と保存は維持。

各幅で外部URLへの `fetch` を試み、CSPにより拒否された。画面操作中のブラウザ要求は静的HTML、JS、CSSのみ。デモの状態はメモリ上で、再読込で初期化した。実端末・公開URL・Firebase Sparkプランは未確認。

## Cloudからの更新

PRでレビュー・CIを経てmainを更新し、そのmainを取得して `npm ci --ignore-scripts && npm run build:demo` を実行する。所有者がSparkプランと対象プロジェクトを確認し、Firebase CLIを対話的に認証した環境で `firebase deploy --only hosting --project kpn-burenai` を実行する。ログイン情報をチャットに貼らない。

GitHub Actions自動デプロイは将来の候補。長期鍵を避けるにはGoogle Cloud Workload Identity FederationとGitHub OIDCを使い、対象repository・branch・environmentを信頼条件に絞り、Hostingに必要な最小権限を専用サービスアカウントに付ける。所有者がIAMとプロジェクト設定を審査し、GitHub environmentの承認とデプロイ対象固定を設定してから導入する。WIFの利用条件、必要API、権限と費用は実プロジェクトで未確認。今回は認証・権限変更や自動デプロイを追加しない。

関連要件: R02、R03、R04、R05、R06、R09、R10、R14。R01の実会議字幕取得、R08の資料、R11/R12/R15/R16の実運用要件は対象外。
