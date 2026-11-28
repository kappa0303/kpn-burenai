# W07 公式料金と請求境界

2026-11-28 JST。USDのオンデマンド単価。クレジット・割引なし。東京 asia-northeast1／大阪 asia-northeast2。利用アカウントの請求通貨・契約SKUは未確認。

| サービス | 無料枠と比較単価 |
| --- | --- |
| Firebase Hosting | プロジェクト単位で保存10 GB、超過 $0.026/GB。製品別ガイドは転送10 GB/月、料金一覧は360 MB/日。いずれも超過 $0.15/GB。差異は適用アカウントで確認。静的配信のみ候補。グローバルCDN。[料金表](https://firebase.google.com/pricing) · [使用量](https://firebase.google.com/docs/hosting/usage-quotas-pricing) |
| Firebase Auth／Identity Platform | 非電話Firebase Authは基本無料。Identity Platform Tier 1（Google・メールなど）請求先アカウント単位で月50,000 MAUまで無料、その先最初の帯 $0.0055/MAU。Tier 2（SAML/OIDC）プロジェクト単位で月50 MAUまで無料、その先 $0.015/MAU。SMSは最初の10通/日無料、超過は実送信課金。日本宛 $0.03/通。試算はGoogleログインと個別参加セッションでSMSなし。Firebase Authは米国処理。[料金](https://cloud.google.com/identity-platform/pricing) · [プライバシー](https://firebase.google.com/support/privacy) |
| Firestore Standard | 1 DB/プロジェクトのみ、太平洋日あたり50,000読、20,000書、20,000削除、保存1 GiB、外向き10 GiB/月。東京・大阪の予算入力は $0.038/$0.115/$0.013（各10万単位）、公式既定Iowa表示 $0.03/$0.09/$0.01。地域SKU表示の現行金額はアカウントで最終照合する。保存・PITR $0.15–0.20/GiB月、バックアップ $0.03–0.04/GiB月、復元・クローン $0.20–0.25/GiBを計画幅（下側は既定米国表示、上側は国内予算用）。TTL削除・PITR・バックアップ・復元・クローンに無料枠なし。TTLは削除単価相当で試算。[地域別](https://cloud.google.com/firestore/pricing) · [請求ガイド](https://firebase.google.com/docs/firestore/pricing) |
| Cloud Run リクエスト課金 | 東京・大阪はTier 1。CPU $0.000024/vCPU秒、RAM $0.0000025/GiB秒、$0.40/100万要求。無料180,000 vCPU秒、360,000 GiB秒、200万要求相当/月。最小インスタンスの待機CPU $0.0000025/vCPU秒＋RAM通常単価。アクティブ、起動・終了を計測する。 |
| Cloud Run インスタンス課金 | 東京・大阪Tier 1。CPU $0.000018/vCPU秒、RAM $0.000002/GiB秒、個別の要求課金なし。無料240,000 vCPU秒・450,000 GiB秒相当/月。寿命全体（待機を含む）を課金、最短1分。Jobsもこの課金方式。無料枠はTier 1の金額で、請求先アカウントの他プロジェクトと共有。[料金](https://cloud.google.com/run/pricing) · [課金方式](https://docs.cloud.google.com/run/docs/configuring/billing-settings) |
| Scheduler・Tasks | Schedulerは月3ジョブ相当無料/請求先、超過 $0.10/ジョブ月。停止中のジョブも対象。最短毎分、認証付きHTTP。Tasksは32 KB単位のAPI・配信試行等、月100万操作無料/請求先、超過 $0.40/100万。HTTP実行と通信は別。[Scheduler](https://cloud.google.com/scheduler/pricing) · [Tasks](https://cloud.google.com/tasks/pricing) |
| Secret Manager | 月6アクティブ版、10,000アクセス、回転通知3の無料枠/請求先。超過 $0.06/版月、$0.03/1万アクセス、$0.05/通知。レプリカごとの課金・地域SKUに注意。Cloud Runの短期IAM資格でGeminiへ接続する候補。[料金](https://cloud.google.com/secret-manager/pricing) |
| Cloud Logging | 月50 GiB/プロジェクト、超過 $0.50/GiB（30日分込み）、30日超 $0.01/GiB月。Requiredバケット固定400日、料金対象外。ネットワークのvended logは $0.25/GiBで別扱い。[料金](https://cloud.google.com/products/observability/pricing) |
| 外向き通信 | Cloud Runの国内向けはPremium Tierのアジア向け初段 $0.12/GiBを計画単価とし、国内の無料枠は見込まない。Cloud Run表の北米1 GiB枠とネットワーク表の宛先別SKUを区別。同一リージョンのGoogle Cloudリソースとの転送はCloud Run表で無料。Firestoreの外向き超過は主要宛先で $0.12–0.14/GiBを計画幅。Hosting rewriteは経路のSKUを照合し二重計上を防ぐ。[Cloud Run](https://cloud.google.com/run/pricing) · [ネットワーク](https://cloud.google.com/vpc/network-pricing) · [Firestore](https://cloud.google.com/firestore/pricing) |
| Cloud Storage（添付時） | 国内Standardは米国限定Always Freeの対象外。地域保管 $0.023–0.027/GiB月を計画幅、フラット名前空間Class A/B $0.005/$0.0004/1,000操作、国内向け初段 $0.12/GiB。Soft Delete保管は別。Firebaseから使う場合はBlaze条件を確認。[料金](https://cloud.google.com/storage/pricing) · [Firebase条件](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) |
| Artifact Registry・ビルド | Artifact Registry保存0.5 GB/月無料/請求先、超過 $0.10/GB月。ビルド時間・転送・継続的なイメージ蓄積は別。[Registry](https://cloud.google.com/artifact-registry/pricing) · [Build](https://cloud.google.com/build/pricing) |

Firestoreの太平洋日境界は日本時間で冬17時、夏16時頃。未使用の日次枠は繰越なし。書込み日と削除日を分け、前月会議の削除は請求日で合算する。月間枠のタイムゾーンや通貨をJSTアプリ台帳と同一視せず、月跨ぎのCloud請求と照合する。Cloud Run、Tasks、Scheduler、Secret Manager等の残余を請求管理者に確認する。[Google Cloud Free Tier](https://docs.cloud.google.com/free/docs/free-cloud-features)

## Firestore操作課金

- 点読取と返却文書数を別計測。空クエリも最低1読、offsetのスキップ文書も課金。索引は通常1,000項目の束ごとに1読。範囲フィールドが1つ以下のクエリは通常索引読取課金なし。orderByと文書名も場面によって範囲と数える。Query Explainで確認（分析実行には実行料金）。ベクトル検索は100項目の別単位でW07対象外。
- 1回のset/updateは文書ごとに1書。索引・文書メタデータは保存容量に入る。トランザクションの競合・再試行は読み直しを予算に含め、失敗のSKU計上、欠落キー・ページ境界は本番相当SKUで実測する。成功書と再試行を分けて追跡。TTL削除はサブコレクションを連鎖削除せず、通常24時間以内の処理で厳密な期限には使わない。
- PITRは平均容量、最低1日相当の場合あり。履歴クエリやエクスポートは読取も課金。バックアップは各コピー容量×保持日数割合、復元は容量単位と復元先の保存・操作。インデックスと復旧領域も独立して測る。[Firestore請求](https://firebase.google.com/docs/firestore/pricing) · [PITR](https://firebase.google.com/docs/firestore/pitr) · [バックアップ](https://firebase.google.com/docs/firestore/backups) · [TTL](https://firebase.google.com/docs/firestore/ttl)
