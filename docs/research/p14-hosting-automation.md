# P14 Firebase Hosting自動デプロイ調査

確認日: 2026-12-01 JST。対象 `kappa0303/kpn-burenai`、main `83a9de5edc5b8a3121e284e2e521970594fcc17c`、Firebase project `kpn-burenai`。本書は設計候補であり、WIFの動作や実プロジェクトのプラン・権限を確認した記録ではない。R15（費用）とR16（安全）を維持する。

## 判定

静的HostingはSparkで無料枠内に配信できるが、Googleの[デプロイパイプライン向けWIF手順](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)は、poolを設定するGoogle Cloud projectのBilling有効化の確認を前提としている。[Firebaseの料金説明](https://firebase.google.com/support/faq)は、Cloud BillingをFirebase projectにリンクするとSparkからBlazeへ移行すると説明する。このため、指定projectのSpark維持と公式WIF設定手順を同時に満たせることは確認できない。Billingを有効にせずWIFが絶対に動作しないと断定する証拠ではない。課金設定変更、別projectの作成や利用をしない。

[IAM API料金](https://cloud.google.com/iam/pricing)はIAM API利用を無料とするが、それ自体はWIF設定時にBillingなしで利用できる根拠でも、周辺APIやログの費用保証でもない。[Hosting無料枠](https://firebase.google.com/docs/hosting/usage-quotas-pricing)はproject単位で、超過時のSparkサイト停止等の制限がある。Blazeに変更して上限を超えた場合の従量課金を許容しない。[GitHubの料金説明](https://docs.github.com/en/actions/concepts/billing-and-usage)では公開リポジトリの標準GitHub-hosted runnerは無料だが、非公開repoや他の利用形態には別条件がある。リポジトリの可視性と所有者アカウントの実際の枠は別途確認する。

Firebase公式の[GitHub連携](https://firebase.google.com/docs/hosting/github-integration)はサービスアカウントのJSON鍵を作成しGitHub Secretへ保存する。これは長期鍵不要という今回の方針を満たさないため採用しない。実行可能なデプロイworkflowは追加せず、権限・認証情報・公開設定の変更も行わない。

## 条件が確認できた場合の設計案

1. 対象repoとmainへのpushのみをトリガーとし、GitHub Environmentでmainのみを許可する。未承認PR、fork、pull_request_targetでデプロイしない。mainの保護・レビューとworkflow変更権限が安全の前提。
2. 標準Ubuntu runnerでチェックアウトし、lockfileに基づく `npm ci --ignore-scripts` と `npm run build:demo` を認証前に実行する。認証後は `firebase deploy --only hosting --project kpn-burenai` に限定。Actionは完全commit SHAに固定し、`contents: read` とデプロイjobだけの `id-token: write` を付ける。credentialsファイルを成果物やログに入れない。
3. GitHub OIDCから短期認証情報を取得しWIFを通じて専用サービスアカウントを使う。providerのattribute conditionをimmutableな `repository_id`、`repository_owner_id`、`ref == refs/heads/main`、`event_name == push`、想定workflowに限定する。名前だけでは所有者名やrepo名の再利用・変更リスクがある。GitHub側Environment、main保護、workflow変更レビューも必要。
4. サービスアカウントにはHosting専用の `roles/firebasehosting.admin` を候補とする。これにはHostingの管理権限があり、単一サイトの最小権限を保証しない。CLIが必要とする追加読み取り権限を公式資料と実機で確認し、Owner/Editorは付与しない。[Firebase製品別ロール](https://firebase.google.com/docs/projects/iam/roles-predefined-product)。WIFのprincipalには当該サービスアカウント上の `roles/iam.workloadIdentityUser` のみを狭く割り当てる。
5. Firebase CLIとWIF credentialsの組み合わせ、実際に必要な権限、トークンの有効期間、Hostingへの成功と他サービスへの不達を検証してから有効化する。固定したCLIのWIF互換性は本作業では未検証。Googleの[auth Action](https://github.com/google-github-actions/auth)はWIFを推奨するが、CLIとの組み合わせが動作する証明ではない。

## 初回公開の代替（所有者が対話認証する場合）

これは自動デプロイではない。所有者がSparkと対象project・Hostingの利用権限を確認後、Cloud上の検証済みmainから実行する。ブラウザ認証はCLIの案内に従って所有者が行い、トークンや認証情報をチャットに貼らない。Hostingだけを公開する。実行前に対象siteと公開内容を確認する。

```sh
git fetch origin main
git switch --detach origin/main
npm ci --ignore-scripts
npm run build:demo
./node_modules/.bin/firebase login --no-localhost
./node_modules/.bin/firebase deploy --only hosting --project kpn-burenai
```

認証の対話手順とアクセス権は環境に依存する。公開後にHosting URL、HTTP応答、PC/スマートフォン表示、静的ファイル取得以外の外部通信がないこと、Spark状態を所有者が確認する。`firebase login` は対話的な利用者認証でありCI用の自動認証ではない。

## 次の判断と未検証

- Google公式サポート等で、BillingリンクなしのSpark projectにおけるWIF pool/providerとSTS/IAM Credentialsの利用可否・費用・必要APIを確認する。可と確認できた場合のみ上記案を実装し、対象限定と料金条件を検証する。
- 利用不可の場合、長期鍵方式は所有者による別途の明示的な方針変更がない限り使わない。Cloudからの対話ログインによる公開を暫定候補とする。長期鍵や別projectを無断で用いない。
- 実projectのプラン・Billing状態・IAM、Hosting siteの有無、WIF/CLI互換性、GitHub environment設定、初回公開は未確認。自動化も公開URLも未作成。
