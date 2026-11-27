# W03 外部AIサービスのデータ取扱い比較

公式資料確認日 2026-11-27｜R05・R07・R08・R12・R13・R15・R16

| 項目 | Gemini Developer API 無料枠 | Gemini Developer API 有料条件 | Google Cloud版 Gemini（旧 Vertex AI生成AI資料の現行案内） | OpenAI API |
| --- | --- | --- | --- | --- |
| 学習・人の確認 | 日本で通常適用される無償条件では入力と出力を製品・ML改善へ利用し、人がレビューする場合がある。地域・課金プロジェクトによる契約例外を別に確認。実会議に使わない。 | プロンプト・回答を製品改善に使わない。安全監視で権限者のレビューがあり得る。監視データはポリシー執行用モデルを除き学習・微調整に使わない旨を確認。 | 許可・指示なしに顧客データで学習・微調整しない。一般契約下では疑わしい利用に対するプロンプト記録・人の確認があり得る。特定契約やモデル別条件あり。 | APIデータは明示的なオプトインがなければ学習に利用しない。データ共有・フィードバック・評価の設定にもオプトインしない。ChatGPTの個人プランとは別契約。 |
| 監視と保持 | 監視ポリシー記載は入力・追加文脈・出力55日。無償の改善用コピーの最大保持は資料から確定できない。 | 同55日。法規制開示の場合を含む。Filesの参照ファイル自体が監視用に複製される条件や個別削除手段は未確認。 | 一般のGoogleモデル向け監視対象・契約を確認。全モデル共通の保持日数は未確認。Frontier/Advanced AI等には最大30日の別条件、モデルごとに追加制約。標準条件でZDRとは扱わない。 | 原則最大30日の不正利用監視ログ。法令や危害防止の延長例外あり。Responsesの標準保存は原則30日。statelessテキストで `store:false` を明示してアプリ状態を抑えても、通常の監視ログは残る。Conversations、Files、Vector Stores等は別の保持期間。 |
| 無料・有料／ZDR | 無料の機密利用を除外。 | 無償枠と適用契約を区別。対象プロジェクトの条件と課金の実適用を照合。標準サービスで追跡可能なZDR・個別監視削除は未確認。 | Cloud課金／SKUと契約を確認。一般の監視はCloud Master Agreementの扱いまたは対象と除外条件を事業者に確認。Advanced AI条件を別に確認。リクエスト／応答ログ、キャッシュ、Live再開、各種Groundingを無効にし、対象機能と設定ごとに確認。 | 有償従量のAPIを前提。無料クレジット・条件は確認対象であり、ZDRの代用にしない。適格性、承認、組織／プロジェクト設定、エンドポイント対応が必要。監視ログからのCustomer Content除外とアプリ状態保存を分け、ZDR、他の監視方式を同一扱いしない。画像／ファイルなど例外を別確認。 |
| 処理地域 | 日本で使えることから保存・推論先を推定しない。 | 有料条件でもGoogle/代理人の施設のある国で一時保管・キャッシュされ得る。日本限定は未確認。 | regional/global endpointと推論・保管保証は別。日本 `asia-northeast1` 候補は対象モデル・機能のデータレジデンシー表、AI監視ログ、契約域で照合。globalで日本域を保証しない。 | 地域プロジェクトは保存と推論の対応を個別確認。公式文書には日本の対象モデル／テキスト系エンドポイントの地域処理設定がある。承認、各機能の適格性、地域処理非対応時のキャッシュ越境、システムデータの対象外条件を確認。 |
| キャッシュ・個別削除 | Filesは手動削除または48時間。対応モデルの暗黙キャッシュ、有効期限と適用データを確認。 | 明示キャッシュは対応モデルで既定1時間の例、TTL指定・削除。Files/キャッシュ削除と監視用保持を別に扱う。 | モデル群で揮発性または保存時暗号化キャッシュの最大24時間など異なる条件。明示キャッシュ、Live再開、ログは無効。顧客が作ったリソース削除と監視用コピーの削除は別。 | キャッシュは選択したモデルと契約に依存。旧方式のメモリキャッシュは通常5〜10分無操作、最大約1時間。対応モデルの拡張方式は最大24時間。新モデルでは設定や既定値が異なる。手動キャッシュ消去手段なし。保存済みリソースの削除で監視ログが消えるかは未確認。 |

個別計画の契約例外、削除窓の技術的実証、地域例外、料金・上限は未確定。Google Cloudの旧Vertex AI文書が現行のGemini Enterprise Agent Platform文書へ転送されることを確認。Google Cloud内の他社ホストモデルは別契約・設定であり、直接OpenAI APIの承認を流用しない。

## 送信と鍵の運用

- 事業者、モデル、API機能、用途、送信分類、処理地域、契約・監視・キャッシュ仕様版を台帳化。変更は管理者レビューと、新しい取扱いの説明・対象者全員の同意後に適用。進行中会議は停止して同意を更新し、休止会議・終了後処理も同意がない事業者へ送らない。自動フォールバックは禁止。
- APIはサーバー側のみ。Cloud RunからGoogle Cloud版を呼ぶ場合は専用サービスアカウントの短期IAM資格を優先。APIキーが必要な場合は秘密ストア、環境・事業者別最小権限、公開不可、回転・緊急失効・利用監査を用意する。アプリのログ、拡張、Web、GitHub、モデル入力に含めない。
- 許可用途による抜粋とトークン上限、参加者名の仮名化、検知した機密値の除去、個人経路の分離。会議コード、参加資格、OAuth、APIキー、AI参照不可原文、他会議の内容を送らない。元ファイルは送信せず、原文保持設定・外部ツール・リダイレクトを拒否。送信先・同意版を取得できない場合は送らない。

一次資料（2026-11-27） [Developer API追加規約](https://ai.google.dev/gemini-api/terms) / [不正利用監視](https://ai.google.dev/gemini-api/docs/usage-policies) / [キャッシュ](https://ai.google.dev/gemini-api/docs/caching) / [Files](https://ai.google.dev/gemini-api/docs/files) / [Google Cloud ZDR](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/zero-data-retention) / [監視](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/abuse-monitoring) / [地域保証](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/data-residency) / [OpenAIデータ管理](https://developers.openai.com/api/docs/guides/your-data) / [地域](https://developers.openai.com/api/docs/guides/data-residency) / [キャッシュ](https://developers.openai.com/api/docs/guides/prompt-caching)。
