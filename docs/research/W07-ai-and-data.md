# W07 AIモデル・契約・データ保持

2026-11-28 JST。要求R05、R07、R08、R12、R13、R15、R16。価格はGoogle Cloud版（Gemini Enterprise Agent Platform、旧Vertex AI生成AI）、Standardオンラインの非キャッシュテキストUSD/100万トークン。出力は思考も計上。Developer API、ChatGPT、Geminiの個人向け契約は別。[W03](https://github.com/kappa0303/kpn-burenai/pull/5) · [W04](https://github.com/kappa0303/kpn-burenai/pull/4) · [公式料金](https://cloud.google.com/model-garden/pricing) · [公式ライフサイクル](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/model-versions)

| 候補（GA、正式ID） | Global 入力／出力 | Non-global 入力／出力 | エンドポイントと用途 |
| --- | ---: | ---: | --- |
| 低コスト `gemini-3.1-flash-lite` | 0.25／1.50 | 0.275／1.65 | Global、US、EU。ML処理は地域指定US/EU。東京の記載なし。低遅延向け、定期要約と通常支援、質問の第一検証候補。 |
| 標準 `gemini-3.5-flash-lite` | 0.30／2.50 | 0.33／2.75 | Global、US、EU、インドのモデル提供記載。Standard PayGoの列はGlobal、US、EU。議事録と複数根拠の比較候補。東京の記載なし。 |
| 国内・上位 `gemini-3.8-flash` | 0.75／3.75、2027-01-01から1.50／7.50 | 0.825／4.125、同日から1.65／8.25 | Global、US/EU、モントリオール、東京。ML処理にも東京明記。東京はProvisioned Throughput欄にも掲載されるが、個別モデル文書のStandard PayGo欄はGlobal、US、EUのみ。Non-global料金表だけでは東京従量の利用可否は確定できない。対象請求先で確認する。複雑な矛盾・国内限定候補。 |
| 高品質対照 `gemini-4-argon` | 11/30まで3.60／18、12/01から7.20／36 | 11/30まで3.96／19.80、12/01から7.92／39.60 | Global、US/EU、ロンドンとシンガポールのモデル提供・ML処理記載。標準従量はGlobal、US、EU。高難度の合成テスト対照。常時使用は予算外。 |

3つのFlashモデルは構造化出力、1,048,576文脈・65,536出力。Argonも構造化出力、入力と出力で1,048,576を共有し、通常の単一セグメント上限は非ストリーム32,768、ストリーム65,536。APIとモード次第の長出力はMVPで使用しない。日本語テキストの試験候補だが、個別仕様に日本語会議の精度・速度SLAはない。敬語、否定、訂正、数字、話者名、方言、重複、議論と結論の区別を合成台本で測る。速度はLiteが低遅延向け、3.8は複雑推論、Argonは長い深い推論を主用途とする製品説明。数値は未測定。3.1 Flash-Liteの最早退役は2027-05-07、3.5 Flash-Liteは2027-07-21、3.8 Flashは2027-09-02、4 Argonは2027-10-13。旧2.5 Flash-Liteは公式退役2026-10-20のため新規選定から除外。[3.1](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-1-flash-lite) · [3.5](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-5-flash-lite) · [3.8](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-flash) · [4 Argon](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/4-argon)

**最初の検証案**は合成データで3.1 Flash-Lite＋3.5 Flash-Lite。Globalは可用性候補だが推論国を限定しない。地域運用の比較は明示したEUマルチリージョンを候補とし、会議情報の越境承認が必要。国内AI処理が必須なら東京3.8の対象アカウント・SKU・商用条件を確認し、未達ならAIはMock、または国内で管理するローカル推論の別検証。東京Firestore・Cloud Runの設置とAIの国内処理は独立。Firebase Authを使う限り認証処理は米国なので、全処理国内条件には認証方式の変更も必要。[ロケーション](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/locations) · [データ所在地](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/data-residency) · [Firebaseの所在地](https://firebase.google.com/support/privacy)

| 機能 | 初期割当・入力の絞り方 |
| --- | --- |
| 定期要約 | 3.1。2分ごとの差分、前回要約・現議題・確定字幕。無発話・同一版は省略。 |
| ここまでの整理／未解決事項／次に話すこと | 3.1。既存構造化状態＋該当断片。存在しない決定や担当を補わない。 |
| 決定事項の整理／宿題の確認／終了前チェック | 3.1。確認済みと候補を区別。終了前は議題状態と必要根拠を使用。 |
| 抜け漏れ確認／別の視点／アイデア・提案 | 3.1。事実根拠と提案ラベル。合成評価で改善が必要な機能だけ3.5を比較。 |
| 矛盾確認 | 3.1で競合候補を抽出。3.5・3.8は複数根拠が競合する場合の評価候補。呼出料を再予約し、既定で自動昇格させない。 |
| 個人質問／共有質問 | 各3.1。本人限定の個人Providerと共有Providerを別インターフェース・資格・入力経路で運用。個人会話は共有・資料・議事録の状態へ混入させない。 |
| 議事録 | 3.5を1回だけ予約。確定した事実と出典から作る。低予算やタイムアウト時は構造化下書きと手動修正。 |

応答時間の合成評価はW06／Phase 5Bの候補を継承（定期AI p95≤5秒、支援6–8秒、質問≤8秒、議事録≤30秒）。根拠と事実95%以上、重要根拠100%、誤決定・架空根拠・個人混入ゼロ。構造化出力はJSON Schemaの対応サブセット、サーバー再検証、元字幕版の照合、思考を含む出力枠。Standard PayGoは組織ティアの優先TPMと各モダリティの制限、容量競合の429を確認。公開表から個別契約のTPM/RPMや速度は保証できない。並行AI数を少数に制限、429は同意・期限・予約内で短いバックオフ、上限で打切り。モデル変更は価格版・用途・地域・契約・試験と利用者同意を管理者が更新する。AI Providerの交換は既存個人／共有型、議事録の別入口、Mockを継承し、本番アダプターと機能能力表は次工程。別事業者への自動切替は禁止。[Standard PayGo](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/standard-paygo) · [W06](https://github.com/kappa0303/kpn-burenai/pull/6)

## 契約と保存の比較

| 項目 | Firestore・周辺基盤 | Google Cloud版 Gemini |
| --- | --- | --- |
| 学習・運用主体 | 会議アプリのアクセスはサーバーIAM。DBの保存契約・CDPAを適用。閲覧、管理者、復旧の役割を分ける。 | 顧客データでの学習・微調整は許可や指示が前提。通常提供の不正利用監視は別。対象Google Cloud契約とサービス固有条項を確定。 |
| 利用者アクセス | 終了+1時間で共通コード失効、正当な参加者のみ+7日まで。期限、撤回、停止、世代、本人資格をサーバーで毎回照合。独立台帳がない場合は拒否。 | AIに会議を再取得する権限を渡さない。送信直前・結果保存直前に同意版と期限を再検証。 |
| アプリ保存・ログ | 共有本文、字幕改訂、議題、派生、索引、資料、キャッシュ、資格を削除。ログは種別・件数・時間・費用のみ。Cloud Runの自動ログのURL、ヘッダ等、および監査メタデータを確認。 | Stateless `generateContent`。明示・暗黙のキャッシュ、永続キャッシュ、リクエスト／応答ロギング、Live再開、Grounding、Files／Interactionsの状態保持を無効化・不使用。暗黙キャッシュは対応モデルで初期有効、メモリ/永続とも仕様上最長24時間。プロジェクトで完全無効を検証。 |
| 回復可能な履歴 | Firestore PITR有効で最大7日、無効でも約1時間の履歴読取。定期バックアップは最大14週、手動エクスポートは別。資料バケットはSoft Delete既定7日、無効化前に削除した物には変更が遡及しない。コンテンツのPITR・バックアップ・エクスポートを無効、資料追加時Soft Delete 0・バージョンなし。 | キャッシュ消去と監視用ログは別。監視コピーをアプリから個別消去できる公式保証は確認できない。 |
| 内部保持・不正利用 | Google Cloud一般の削除説明はバックアップ含め最大約180日。CDPA上の削除手続・例外、実製品操作と照合。7日の物理上書き保証なし。 | 通常のGoogleモデル・オンライン規約は疑わしいプロンプトを最大90日、権限者がレビューし得る。Cloud Master Agreementはこの通常のプロンプトロギングから既定で除外。オンライン契約の免除・適用モデル・対象プロジェクト・範囲を書面確認する。Frontier指定モデルは最大30日の別枠で入出力が対象、Advanced AIも別。指定の有無は事業者の現行表で確認。 |
| 地域・越境 | Firestore/Storage/Cloud Run東京と、米国Auth、グローバル静的CDN、Billing/IAM/サポート/監査のサービス情報を区別。 | 保存地域、ML処理地域、監視ログ地域、サービス情報・サポート・再委託先を区別。Globalは地域保証なし。地域指定は対応行と契約範囲を個別に照合。 |
| 個人情報と契約 | 責任主体、目的、本人への説明、委託範囲、再委託先、事故通知、権利対応、データ削除、管理者職務を運用者が確定。 | CDPA・サービス固有条項とモデル提供者／契約主体を記録し、外国移転の該当性、必要な説明・同意等を運用主体が個別判断。送信元地域、保管、処理先は別。 |

[Google Cloud規約](https://cloud.google.com/terms/) · [サービス固有条項](https://cloud.google.com/terms/service-terms) · [CDPA](https://cloud.google.com/terms/data-processing-addendum) · [再委託](https://cloud.google.com/terms/subprocessors) · [Google Cloud削除](https://docs.cloud.google.com/docs/security/deletion) · [AI ZDR](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/zero-data-retention) · [不正利用監視](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/abuse-monitoring) · [PITR](https://firebase.google.com/docs/firestore/pitr) · [バックアップ](https://firebase.google.com/docs/firestore/backups) · [Storage Soft Delete](https://docs.cloud.google.com/storage/docs/soft-delete) · [個人情報保護委員会・外国にある第三者](https://www.ppc.go.jp/personalinfo/legal/guidelines_offshore/)

Developer API有料も標準不正利用監視（公開資料で55日）を別に持つ。無料の製品改善利用条件は実会議に使わない。OpenAI APIも学習の既定と監視を区別し標準は最大30日、対象endpoint・ZDR承認・ファイル/アプリ状態を個別確認。どちらも契約審査なしで切替先にしない。[Gemini API利用規約](https://ai.google.dev/gemini-api/terms) · [Gemini API監視](https://ai.google.dev/gemini-api/docs/usage-policies) · [OpenAI APIデータ管理](https://developers.openai.com/api/docs/guides/your-data)

## R12の承認を求める事項

1. 終了+7日までの利用を維持し、期限時点で利用不可・送信不可、稼働系削除の完了を個別確認する案。瞬間的な物理消去、バックアップ・約1時間の製品履歴、事業者内部残存、手元に明示出力したファイルの回収は区別し、同意文面に記載する。削除の遅延・失敗は遮断とアラート、復旧時は独立台帳との照合を先行。アプリの期限を延長しない。承認までは合成のみ。
2. 7日で復号不能が必須なら会議鍵と個人鍵を分離、復旧できない個別鍵失効まで実証。共有キーだけの廃棄扱い、ログ／外部AI受領済み、端末書き出しには効果が及ばない。7日全コピーの物理消去が必要なら現行マネージド案は承認不可。外部送信・保存なしへ縮小するか適合事業者選定。
3. 監視コピーが7日超となるオンライン契約を承認するか、適用除外・短期保持を書面で得るまで実AIを保留するか。対象モデル、API、機能、処理地域、免除の取得主体、料金と最低契約、期限、法令例外を記録。全参加者へ説明して選択を取得し、同意撤回は送信停止・効果の及ぶ保存先の削除に反映。事業者内部の遡及取り消しには保証なし。
4. Firebase Authの米国処理と、AIのEU候補／東京候補の可否を別々に決める。個人履歴の端末保存、終了後のアクセス、放置時の強制隔離、運用者監査ログの分類と期間も承認対象。
