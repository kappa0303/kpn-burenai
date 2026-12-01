# P11 クラウド試験環境と開発状況

調査日: 2026-12-01 JST
対象ベース: `427c88a8107ad9ed7daf2dd6b4522e279fe36df1` (main)。PR #24 (`3e059129b1bef3bd0c5998545e0388e4f531f5ee`) とPR #25 (`a5c178222e6da4a14c0828c9687a12b7ab077393`) はいずれも未マージ。
目的: Windows/WSL2の追加整備をせず、Mock AIの会議支援試作をブラウザから試す計画を定める。これは提案・調査であり、確定アーキテクチャ、実データ利用許可、課金・デプロイ許可ではない。

## 確認した正本と範囲

- `AGENTS.md` と `docs/requirements/initial-spec.md` を確認。基本要求 R01〜R16 はベースライン。個人情報分離、同意、サーバー側認可、予算制御、保持/削除を維持する。費用・公開・権限拡大を伴う実験は事前承認が必要。
- 最新mainは `427c88a` (`Document P03 publication readiness`)。作業開始時のcheckoutは50コミット遅れていたためorigin/mainへ切り替えた。開始時点の作業ツリーにユーザー変更はなかった。
- GitHub APIでPR #24「P07 CI復旧とWindows起動・停止安全性の改善」とPR #25「P11 クラウド試験環境の調査と計画」の状態を独立確認。両PRは未マージで、PR #24のマージ済みという以前の記述は誤り。PR #24の変更内容・CI改善の記録とWindows補助機能はmainに含まれないため、P12では再実装せず、将来取り込む場合も別の変更として扱う。
- PR #25 head `a5c178222e6da4a14c0828c9687a12b7ab077393` に対して、GitHub Actionsの `MVP foundation` と `W01-P synthetic tests` の2 workflowが2026-12-01に成功したことをGitHub APIで確認。PR #24のCI結果とは別の実行。
- Firebaseの既存設定はAuth/Firestore Emulatorとセキュリティルールで、実Firebaseプロジェクトの接続設定・Hosting・デプロイ定義はない。これまでの合成試験は主にMemory StoreとEmulatorを使い、実クラウド費用は未計測。
- 現行環境にWindows/WSL2やWindows Chromeはない。過去に合格したCI・合成試験は再実施していない。

## PR #24の独立評価

| 分類 | 変更と確認 | 評価・反映方針 |
| --- | --- | --- |
| CI改善 | `.github/workflows/mvp-p0.yml`、`mvp-p5b-endurance.yml`、`w01-p.yml`。CI分類、手動実行、`contents: read`、完全SHAのAction参照、標準Ubuntu runner等。PR記録では通常PRの分類後に対象ジョブが成功。手動dispatchと120分実時間耐久は未実施 | 提案と変更は未マージPR #24内にあり、mainのCIはベース `427c88a` のまま。P12ではworkflowを変更せず、同PRのCI改善を再実装しない。耐久試験を通常PRに戻す判断もしない。PR #24時点の結果を再走させない。このP12のCI結果は新PRのチェックで確認する |
| Windows開発補助 | `scripts/windows/dev.ps1` の起動・停止時ロールバック、PID/CIM親子関係/作成日時の検査、原子的状態保存、排他。`test-start-rollback.ps1` とWindows手順を追加。PR記録ではLinux上の失敗模擬は成功、Windows実機の正常停止・競合・誤識別は未検証 | 変更と安全策は未マージPR #24内にあり、mainにはない。ユーザーの制約に従い、P12ではWindows/WSL2向けの追加作業・開発補助機能・実機試験をしない。将来行う場合はP12から切り離した優先度判断が必要 |

この2分類はPR #24の内容の評価であり、本P12では再実装しない。mainの `427c88a` にPR #24の変更が取り込まれているという意味ではない。PR #25の記録をPR #24の状態・CI結果の証拠として扱わない。

## 実装状況

| 領域 | mainで確認できる実装 | 試験公開のギャップ |
| --- | --- | --- |
| 試作UI | `apps/web` にReact/Viteの会議・主催者画面、支援・タイムライン・議事録の画面経路 | Mock試作は開発サーバーとローカルAPI構成を前提。Hostingのビルド/配信設定、画面のクラウドAPI接続、HTTPS本番Origin設定はない |
| API/会議機能 | `apps/api/src/core` に会議状態、認可、同意、字幕改訂、AI文脈、支援・チャット・議事録、予算、保持/隔離/削除ロジック | `apps/api/src/local-config.ts` がloopbackのAuth/Firestore Emulator、demo project、127.0.0.1:8787に固定。実クラウド用アダプター、Cloud Run用起動/ヘルス設定、HTTPSプロキシ設定はない |
| AI | `packages/ai-mock` とWebのMock経路を実装。Mockは合成出力 | 実AI Providerは接続しない。CloudでもMockのみを許可する起動設定とネットワーク拒否の確認が必要 |
| データ | Firestoreスキーマ/Rules/IndexesとEmulator adapter。Auth/Firestore統合回帰あり | Emulator用設定を実Firestoreへ向けるだけでは不十分。実プロジェクトのRules、IAM、認証、保持、バックアップ、費用を別途審査する必要がある |
| Chrome拡張 | 合成専用送信・ACK・再送の試験経路、Meet字幕取得の試作とCI回帰 | 実Meetからクラウド送信する固定HTTPS経路は承認・実装済みと確認できない。Mockブラウザ体験には不要。実会議には接続しない |
| 資料・運用 | 予算台帳、R15の400円警告/450円受付制限の合成ロジック、保持/削除設計 | 外部Provider請求、実サービス請求、実環境での費用上限を実証していない。資料アップロードは未実装/未開放 |

したがって、会議支援機能の核は合成環境で広く実装済みだが、一般ブラウザに公開できるクラウド構成と安全な実クラウドAPIは未実装。会議システムの完成を優先し、開発支援環境の拡張は行わない。

## 推奨するブラウザ試験環境

### 推奨案: Firebaseを使う隔離済み一時試験プロジェクト

静的WebはFirebase Hosting、APIはCloud Run、データはFirebase Auth/Firestoreを同一の専用・本番別Firebase projectで使用する構成を候補にする。全機能をMock AI固定とし、既存のHosting/Auth/Firestore技術を活用する。Cloud Runはrequest-based、min instances=0、max instances=1、短いrequest timeout、低い同時実行・最大bodyサイズにする。試験目的は合成会議をChrome/スマホブラウザから操作し、画面・会議状態・同期・Mock支援・終了・削除を確認すること。インターネット利用者へ広く公開せず、招待制の短期試験URLを使用する。

Cloud Run/Firestore接続前には、現在のEmulator専用 `local-config.ts` と `firestoreStore()` の設計を分離し、環境ごとに明示的な設定を要求する。未設定・誤project ID・資格情報の誤りは起動拒否とし、Cloud専用設定は本番Firebase projectを参照できないよう固定allowlistする。Firebase Authは主催者に限定し、試験参加者は合成会議の承認制とする。管理者IAMを会議主催者と分離する。App Checkは追加防御であり、サーバー側認可の代わりにはしない。

HostingからCloud Runへのrewriteは同一projectに揃える構成を想定する。ただしCloud Billingの紐付けはFirebaseをSparkからBlazeへ変えるため、Firebaseサービスを使う開発者にLinux導入は要求しないが、所有者には一度だけBilling/IAM設定が必要となる。現mainにはこの構成を動かす実装がないため、今はデプロイしない。

### 費用見積と上限

| 項目 | 想定費用/月 | 条件・リスク |
| --- | ---: | --- |
| Hosting | $0を目標 | 現行Firebase Hosting無料枠内（保存10GB、転送日次360MB）で利用。Blazeでは無料枠超過に課金されるため監視が必要 |
| Cloud Run API | $0〜数百円程度を目標 | request-based無料枠内なら無償になりうる。無料枠を超えた場合、リージョン、vCPU/メモリ、実リクエスト時間、ネットワーク転送に従量課金。max instances=1とmin=0でも請求額の絶対上限にはならない |
| Auth / Firestore | $0を目標 | Firebaseの無料利用枠内に制限する。Firestoreの読書き、保存量、index、ログ、長期保持、削除照合を実請求で確認していない。PITR/バックアップ等の有料機能は有効化しない |
| 合計 | 目標 $0、計画上の許容目安 500円/月以内 | 為替や課金対象プロジェクトの既存利用量により変動。Cloud Billing明細と試験前後の差分が確認できることが条件 |

金額は見積の目標であり保証額ではない。Firebase Hostingは現行無料枠を持つ一方、Cloud Run等のPaid Google Cloud製品はSparkでは利用できず、Billing linkでBlazeに移行する。Cloud Billingの予算通知はそれだけでは利用を停止しない。Google Cloudは現時点で特定サービス/プロジェクト向けSpend Cap機能を案内しているが、アカウント・リージョン・対象サービスの適格性と実際に設定できることを所有者が確認するまで、500円のハード上限として計上しない。適格なSpend Capが使えない場合、500円以内の保証が必須ならCloud Run/Blaze試験を開始しない。

費用の公式根拠（2026-12-01確認）: [Firebase料金プラン](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)、[Firebase Hostingの無料枠・超過料金](https://firebase.google.com/docs/hosting/usage-quotas-pricing)、[Cloud Run料金と無料枠](https://cloud.google.com/run/pricing)、[予算通知は費用を自動停止しない](https://cloud.google.com/billing/docs/how-to/budgets)、[Spend Capの設定・適格条件](https://cloud.google.com/billing/docs/how-to/budgets-spend-caps)。正確な日本円額は所有者の課金アカウント、region、為替、既存利用量を使いデプロイ承認前に見積もる。

## Mockから実AIまでの段階計画

1. **コード準備（課金・デプロイなし）**: Cloud用config分離、Hosting rewrite/API起動とヘルス、Firestore/Auth adapter、Cloud上のMock専用フラグ、環境別rulesと認証、短期試験用デプロイ手順を実装する。既存試験結果は再利用し、差分に関係する試験だけをCIで実行する。secret、実字幕、公開招待コードを成果物に入れない。
2. **所有者の構成審査**: 専用project、地域、Billing、Spend Cap適格性、IAM最小化、OAuth/Auth許可ドメイン、削除/バックアップ、ログ/保持、課金通知、ロールバックと削除を一画面ずつ確認する。試算と総額500円以内の制御が成立した場合だけ作成/デプロイを別途承認する。
3. **合成Mock試験公開**: 3〜4人分の固定合成ユーザーと合成字幕だけを使い、招待されたブラウザから操作。開始/停止、同意、話者訂正、Mock支援、共有/個人分離、議事録、予算停止、終了後の期限/削除を確認する。Chrome拡張Meetモード、外部AI送信、実会議は無効。
4. **短期運用と撤去**: 請求・quota・ログを試験単位で採取。1回の試験を終了後、資格失効、会議データ削除と照合、Hosting/Run/Firestore/Auth資源とDNS・IAM・Billing設定の撤去を行い、請求明細の遅延反映を確認する。撤去完了まで次の試験を開始しない。
5. **実AI準備（本書では接続しない）**: 用途と参加者同意、Provider契約/データ保持/学習条件、地域、正式モデルID/SKUと最新価格、Gemini/Vertex AIのAPI境界、専用service account最小権限、秘密鍵保管、個人経路と共有経路のIAM分離、入力フィルタ/引用・日本語品質・失敗時停止、台帳の実請求照合を文書化。Mockと実AIを同一セッション中に透過的に切り替えない。
6. **個別承認後に限る接続**: 合成入力だけの別プロジェクトでProvider接続を実装・検証する。Provider key/権限、送信先/用途、上限/停止策、費用、同意と保持について所有者が個別承認し、短時間試験後に課金・出力・ログ・削除を照合する。今回の指示ではこの段階へ進まない。

## 試験公開までの残作業と所有者操作

### 開発側の残作業

- [x] PR #24/#25の未マージ状態と誤記を訂正する。P12のブラウザデモを静的成果物で実装する。
- [ ] 本書の第2段階（Cloud Run/Auth/Firestore統合試験）設計を別途レビューし、issue/実装フェーズを切る。
- [ ] APIのlocal-only設定とStore adapterを環境境界ごとに安全に分割する。
- [ ] Firebase Hosting/Cloud Runの同一project構成、CORS/Cookie/CSRF/Origin、Auth、サーバー認可、Firestore Rules/IAM、App Checkの設計と自動テスト。
- [ ] Mock固定と実AI依存・外向き通信の不在をCloud起動設定で検証する。
- [ ] デプロイ前に料金計算、Spend Cap適格性確認、要求された500円上限を検証する手順を用意する。
- [ ] 短期の合成ブラウザ試験、監査記録、削除・撤去のrunbookを用意する。

### 所有者操作（上記コード準備後、費用承認の前提）

- [ ] 専用Firebase/Google Cloud projectの作成者、所有者、請求先、予算を指定。
- [ ] Hosting/Auth/Firestore/Cloud Runのregionと運用期間を選び、現在の既存プロジェクト費用と切り分ける。
- [ ] Spend Capの利用可否をCloud Billingで確認。利用できなければ「500円以内の保証」を維持するか、別方式/費用要件の変更を決める。
- [ ] Authの招待利用者と管理者を指定。個人データ/実Meetを扱わない試験範囲を確認。
- [ ] 実費用見積と構成のレビュー後に限り、project/Billing/Cloud Run資源作成と短期デプロイを個別承認。
- [ ] 最終試験日後に削除者が資源を撤去し、削除/課金明細確認の記録をレビュー。

本書の調査では、プロジェクト作成、Billing変更、resource作成、deploy、API key発行、実AI接続、実Meet送信を実施していない。

## P12 第1段階の実装記録

第1段階のブラウザデモは、第2段階のCloud Run/Auth/Firestore統合試験とは独立した静的SPAとして実装する。既存 `apps/web` の会議画面と `Meeting` コンポーネントを再利用し、`?demo=1` ではなく専用の静的エントリポイントから固定合成データとクライアント内Mockだけを使う。デモ側には `/api` 呼び出しを実装せず、CSP `connect-src 'none'` で通信を遮断する。Firebase Hosting設定は `apps/web/dist-demo` の静的ファイル配信のみで、API rewrite、Auth、Firestore、Cloud Run、実AI設定を含めない。

画面上の操作はこのタブ内の一時状態で模擬する。複数端末間の同期、認証、同意の証跡、永続保存、Meet連携、字幕入力、外部AI、資料アップロード、実際の認可・費用・削除保証は提供しない。これは画面・操作性・機能評価に限る試作品で、統合試験・セキュリティ検証・本番運用の代替ではない。Firebase Hostingの現行無料枠で静的配信は可能だが、実際の公開前にFirebaseプロジェクト選択とCLI認証は必要である。Firebaseプロジェクト・課金設定・Hostingサイトの作成と公開は今回行わない。

## 関連文書と未検証

- 基本要求: [`docs/requirements/initial-spec.md`](../requirements/initial-spec.md)
- Cloud/Windows開発ワークフロー: [`docs/handover/mvp-p5d-e-dev-workflow.md`](../handover/mvp-p5d-e-dev-workflow.md)
- Mock/予算・Firestore操作: [`docs/testing/mvp-p5d-b-budget.md`](../testing/mvp-p5d-b-budget.md)、[`docs/testing/mvp-p5d-c-ai-context.md`](../testing/mvp-p5d-c-ai-context.md)
- 削除/保持と未確認費用: [`docs/testing/mvp-p5d-d-retention-recovery.md`](../testing/mvp-p5d-d-retention-recovery.md)
- 合成PC/スマホからクラウドへ移る前提: [`docs/testing/mvp-p5b-device.md`](../testing/mvp-p5b-device.md)
- 未検証: 実Firebaseプロジェクト、Cloud Run API adapter、Hosting→API統合、Cloud上の認証・Rules・IAM、実請求、Spend Cap適格性、ブラウザからの遠隔試験、7日後の事業者バックアップ消去。
