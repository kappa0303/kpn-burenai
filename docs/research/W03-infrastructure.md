# W03 Cloudflare・Firebaseの再評価

R01・R05・R08・R10〜R16｜公式資料確認日 2026-11-27｜判断と費用は仮説

両候補に、同一オリジンの認可ゲート、共有と個人の資格・実行領域分離、非公開ファイル、期限台帳、復旧隔離、事業者契約・同意を要求。厳格な物理消去も含む場合は両案とも条件未成立。

| 評価軸 | Cloudflare Workers Free＋DO＋非公開R2 | Firebase Auth/Hosting＋Cloud Run＋Firestore＋非公開Cloud Storage |
| --- | --- | --- |
| 認証実装 | Google OIDC交換とセッション・CSRFを独自に構成。ゲスト認可、端末復帰、WS失効、認証メタ保管も実装。 | GoogleログインとIDトークン検証の管理機能。ゲスト・会議ACL・再参加は両案とも独自。BFFでセッションを管理。 |
| アクセス制御・リアルタイム | 会議DOで順序・ACK・ACLを直列化、休止WS。各bindingの権限分離、接続の失効確認は独自。 | Rulesはクライアント用、サーバーSDKはIAM。BFFを強制し、SDKの高権限経路にスコープを持たせる。短いポーリングから開始。直リスナー導入時は失効・オフライン永続化・期限と課金を再検証。 |
| 個人分離 | 別Workerとbinding。個人本文をSQLiteへ書く場合の30日履歴が課題。 | サービスアカウント、別DBまたはプロジェクトで境界を作る。Firestoreの無料枠は原則1プロジェクト1DB。追加DBの費用やIAM粒度を実環境確認。どちらも個人履歴を揮発型にする案を優先。 |
| 消去・バックアップ | SQLiteのPITR期間30日。再公開防止は別制御面。R2の明示削除とlifecycleで補完。 | Firestore PITR・スケジュールバックアップ無効、Storage Soft Delete 0で顧客可用な復旧窓を減らせる。標準履歴と事業者保全は残る。 |
| 運用・障害復旧 | FreeのCPU・イベント枠・保存行が制約。アラーム再試行後の監視、オンデマンドの隔離PITRに運用手順が必要。PDFの隔離処理は別基盤を要し得る。 | Authと既存Firebase運用知識を活用可能。スケジューラー、DB、バケット、IAM、ログの構成要素は増える。バックアップ無効化で誤削除の回復性が下がる。 |
| 地域 | 北東アジアのロケーションヒントはベストエフォート。DO/R2/Worker全体の日本限定は未確認。 | 東京の対応SKUを組み合わせられる。Auth・サポート・ログ・AIを含む全体の日本固定は別条件。 |
| 追加費用 | Workers Paid $5/月から。160円×1.15換算で約920円相当。Free内で処理可能なら本体見込0円。R2 Standard従量・消去余裕・独立監視・鍵保管・ログは別。 | StorageにはBlaze、Cloud RunもCloud Billing管理。初期構成で従量0円の範囲があっても、TTL、補助DB、Cloud Storage、解析・ログ・通信・復旧の各SKUを計上。 |
| 保守とロックイン | DOの状態・アラーム・WS APIの移植コスト。OIDCとR2 S3互換は移行しやすい。 | Auth/Credentials、Rules、Firestoreのドキュメントモデルへの依存。Cloud RunコンテナとStorageアダプターは移行しやすい。 |
| 工数見積もり（比較の仮説） | 共通実装に加え、OIDC・WS/休止/失効・隔離復旧の差分を約8〜14人日。監視・復旧訓練込み月約2〜4時間。 | 共通実装に加え、Auth/複数IAM・短期配信・失効・消去スケジューラの差分を約6〜11人日。構成点検と請求/復旧確認で月約2〜4時間。 |

工数は少人数・1人実装で初回の検証までの比較枠。共通の権限、資料・AI分離、テストやレビュー、契約審査、長期保守を含まず、予算R15の利用料とも分ける。

## R15 費用再計算

W02の4人・各月30回、標準の入力/出力トークンと、160円/USD×1.15を流用。Google Cloud版Gemini 3.1 Flash-Liteの公表Standard単価（入力/出力、USD/100万）は、Developer API $0.25/$1.50、Google Cloud Global $0.25/$1.50、Non-global $0.275/$1.65。Priority単価を使わず、割引クレジットとキャッシュなし、対象モデル・東京での実利用可否は未確定。

| 会議長 | 月の入力／出力（百万） | Developer API（円） | Google Cloud Global（円） | Google Cloud Non-global（円） | Non-global・AI費のみで450円以内の回数 |
| --- | --- | ---: | ---: | ---: | ---: |
| 60分 | 2.523 / 0.360 | 215.4 | 215.4 | 237.0 | 56 |
| 90分 | 3.765 / 0.5355 | 321.0 | 321.0 | 353.1 | 38 |
| 120分 | 4.911 / 0.6975 | 418.4 | 418.4 | 460.3 | 29 |

W02のFirebase資料満額例は月約127円追加。60分×30回のNon-global＋資料満額なら約364円、120分×30回なら約587円。120分・月30回ではAI費だけで約460円。例えば月20回ならAI約307円＋資料を同率で約85円、計約392円。少量資料・低頻度の試験案であり、実請求・地域対応・契約費・初期入金、KMS/解析、管理主体の追加料金は別。Developer APIの最低$5 Prepay適用は月の従量料とは別に初月支出を押し上げる。配信方式の実測を行い、予算台帳・日限度の余裕を先に確保する。

- 400円は管理者だけに通知。発行前に費用・最悪出力・同時実行分を原子的に予約。450円はW02のAI等の縮退案で、AI以外の見込み・削除余力も別枠で確保し、水準は試験で調整。請求遅延・税為替・他サービスSKUを含め、通知だけで総請求の上限にはならない。
- 無料枠のハード停止を消去の代替にしない。制御面の別メーター・同日集中・外部アクセスによる消耗を試験。Cloudflareは日次余裕、Firebaseは分析・ログ・転送・TTL・スケジューラーを個別計測。どちらも停止後の消去監視が必要。

一次資料（2026-11-27） [Workers料金](https://developers.cloudflare.com/workers/platform/pricing/) / [DO料金](https://developers.cloudflare.com/durable-objects/platform/pricing/) / [DO地域](https://developers.cloudflare.com/durable-objects/reference/data-location/) / [R2料金](https://developers.cloudflare.com/r2/pricing/) / [Firestore料金](https://firebase.google.com/docs/firestore/pricing) / [Firebase Storage課金](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024) / [Cloud Billing予算](https://cloud.google.com/billing/docs/how-to/budgets) / [Google Cloudモデル価格](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing) / [Gemini Developer API料金](https://ai.google.dev/gemini-api/docs/pricing) / [Gemini Developer API課金](https://ai.google.dev/gemini-api/docs/billing) / [W02費用表（固定版）](https://github.com/kappa0303/kpn-burenai/blob/7ad3deca56dffe852541e5d4b3ffeb7e58717551/docs/research/W02-infrastructure-costs.md)。
