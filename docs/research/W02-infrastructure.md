# W02 インフラ構成・運用費用の技術調査

2026-11-27（JST）｜調査・設計案。採用決定前。小規模な日本語Meet会議（3〜4人）。

## 結論

**第一候補は Cloudflare Workers Free＋SQLite Durable Objects＋休止対応WebSocket＋Gemini Developer API有料枠。** 代表者Chromeだけが字幕を取得し、固定HTTPSのPOSTで送る。原文と配信の状態は会議単位に閉じ、参加者Webには共有タイムライン・共有チャットを配信する。資料を扱う段階では非公開R2 Standardを追加候補とする。最初のAIモデルは新規利用向けの `gemini-3.1-flash-lite`。利用資格がある場合は2.5 Flash-Liteも同じ日本語台本で比較する。

4人・120分×月30回、定期要約2分、支援・チャット・議事録込みで**約418円／月**（1ドル160円、税・決済差の予備係数1.15）。同条件で180円なら**約471円**、運用上の450円停止線により終盤の利用は縮退または停止する。大量文脈、強いモデルへの一律切替、1分更新の常用、同意できない外部保持条件がある場合は再選定する。Gemini Prepayが適用される場合は最低$5の**初回入金**が必要で、160円・同係数なら約920円。初月の現金支出も500円以内なら、合成データの無課金検証までが第一段階。[詳細費用](W02-infrastructure-costs.md)

## 調査の基準と結果の扱い

- [基本要求 v0.1](../requirements/initial-spec.md) と [AGENTS.md](../../AGENTS.md)、[W01 PR #1](https://github.com/kappa0303/kpn-burenai/pull/1)、統合版「会議支援」を確認。W01は未マージのため、[調査](https://github.com/kappa0303/kpn-burenai/blob/2f9ccdf9db0092ede63b0100c6e8963a1107badd/docs/research/W01-caption-acquisition.md)と[イベント契約・検証計画](https://github.com/kappa0303/kpn-burenai/blob/2f9ccdf9db0092ede63b0100c6e8963a1107badd/docs/testing/W01-caption-acquisition-test-plan.md)をコミット固定で参照する。W01の専用MV3/標準字幕DOM監視は試験候補。TranscripTonicの終了後WebhookやMeet公式の終了後文字起こし経路は会議中の配信案に含めない。
- **事実**は引用先の公式料金・仕様・規約。**試算**は設定した入力による概算。**提案**のしきい値・設計は検証で見直す。日本語精度・応答速度、実請求、保持条件の個別適用は未検証。W02指定の30/60/120分に、R15の90分を追加した。
- [判断案・比較採点](../decisions/W02-infrastructure-proposal.md) / [検証計画](../testing/W02-infrastructure-test-plan.md) / [実装指示案・引き継ぎ](../handover/W02-infrastructure.md)

## A. インフラと通信

| 方式 | 適する経路 | 利点・制約 | 判断案 |
| --- | --- | --- | --- |
| HTTPS POST＋ACK | 拡張→受信、操作・質問 | MV3再起動と独立した再送を設計しやすい。バッチ、圧縮前サイズ上限、冪等キー、入力検証が可能。受信側のコミットまで待ってACK | W01に合わせ通常10秒、2秒・15秒・確定時を比較 |
| WebSocket | サーバー→複数端末の共有イベント | 更新だけを即時配信。再接続、認可失効、再開カーソルが必要。CloudflareではHibernation APIを利用 | 第一候補。共有イベントの受信専用を基本とする |
| SSE＋POST | 一方向の画面配信、AI回答ストリーム | HTTPで単純、イベントIDを使った再開が可能。ブラウザ標準EventSourceは任意認証ヘッダーを設定しにくく、同一サイトCookie等が必要。CSP、プロキシ、モバイルの長時間接続を検証。Cloud Runのストリーム接続は接続維持コストとタイムアウトを計上 | 代替配信、または単一のAI回答用。高頻度の共有処理からは分離 |
| 10〜15秒ポーリング | WS遮断時の互換経路 | 実装容易。4端末・120分で10秒なら2,880回（15秒なら1,920回）。無更新でも発生。非表示時停止、401/429バックオフ、cursor/ETag、会議終了で停止 | 限定的な代替。全文再取得を禁止 |

| 構成 | DB／配信／認証 | 少人数での費用と制約 |
| --- | --- | --- |
| Cloudflare Workers Free / Durable Objects / 必要時R2 | 会議ごとのSQLiteに字幕・状態・共有イベント。個人領域は別DO、月間予算も別DOで直列化。同一オリジンWeb、Google OIDCの主催者とゲストセッション。WSを休止可能にする | 基本構成$0、Free上限で失敗。CPU制約、認証・通知・消去ジョブを設計する負担あり。DOの30日PITR、設置場所、R2従量請求が採用条件。Paidは$5/月から |
| Firebase Hosting / Auth / Firestore Standard / Cloud Run / Cloud Storage | Googleログイン＋ゲストのアプリ側会議ACL。Firestoreのリアルタイムリスナーは共有コレクションに限定。Cloud Runの短いHTTP処理で受信・AI呼出。資料は非公開のStorage | 既存のFirebase運用経験を活かせる。無料枠内に収まりやすいがCloud Run・Storageには課金アカウントが必要。東京のStorageは米国Always Free対象外。セキュリティルールに加えてAdmin SDK経路でもACLを強制。TTL削除は有料で即時性に依存しない |
| Supabase Free / Postgres / Realtime / Auth / Edge Functions / Storage＋静的ホスト | RLSで会議と本人を分離し、共有はprivate Broadcastチャネル。SQLで監査・移行しやすい。Edge FunctionからAI、資料は非公開。主催者OIDCと匿名ユーザーに会議セッションを追加 | 基本$0、月4回程度では低活動の週に休止する可能性。Freeのバックアップ・復旧と停止時の期限処理が弱い。Proは$25/月から。DB上のRLSだけに頼らずサービスロール経路・チャネルの権限も検証 |

```mermaid
flowchart TD
  Meet["Google Meet 標準字幕"] --> Chrome["代表者のChrome MV3"]
  Chrome -->|"HTTPS POST と ACK"| API["Workers API と認証"]
  Web["参加者のスマホ・PC"] <-->|"操作・共有WebSocket"| API
  API --> Room["会議DO・SQLite"]
  API --> Private["本人専用DO"]
  API --> Files["非公開R2 資料"]
  Room --> AI["AI実行処理"]
  Private --> AI
  AI --> Meter["月次予算DO"]
  AI -->|"許可済みの最小文脈"| Provider["Gemini API"]
```

### 受信・同期・復旧（R01／R02／R06／R10〜R12）

- W01の `meetingId/sessionId/eventId/seq/revision`、取得時刻、推定確定、話者表示名の契約を維持。拡張の代表タブに短期の会議・世代限定資格とリース。固定HTTPS、リダイレクト拒否、1世代1本、64 KiB・300改訂・保持60秒等のW01候補値を出発点にする。状態と世代を照合し、保存と最新改訂・配信カーソルを同一DOトランザクションで更新。コミット後にACKし、送信後の配信失敗は再読込で補う。同じ世代・キーの再送は再ACK、内容衝突と旧世代は拒否。開始前・停止中の取得なし。停止・終了確定後の受理なし。
- 共有WSへ出すのは会議内の共有イベント。原文ライブ表示を有効にする場合も同意した権限の範囲で出す。サーバー採番の共有カーソルを付け、接続時にセッションと会議所属を確認。接続後も期限・権限更新をチェックし、撤回・退出・期限で切断。最終カーソル以降を取得して重複を消し、穴や期間外はスナップショット＋続きに切り替える。スマホ復帰、複数端末、デプロイ時の再接続を試験する。個人回答は本人の認証済みHTTP経路でのみ取得する。
- 一時停止・同意撤回・長時間無字幕で定期処理を止める。接続断はW01の上限付きメモリ再送。サーバー障害はバッチ再送と復元カーソル、AI障害は字幕・既存の要約を維持し遅延表示。確実に届かなかった区間は見えるようにする。放置の場合は120分を超える利用に承認済み延長を要求し、無操作・リース失効で取得とAIを停止。明示終了しない部屋の削除起点はR10/R12と整合する運用決定が必要。提案は隔離後に最終有効時刻を基準に7日以内で削除し、主催者の延長で期限を無制限に伸ばせない設計。
- 通常復旧は保管中の最新データを利用。永続化前の消失は欠損扱い。PITRが必要なら隔離環境で、外部送信を停止し、期限切れ・撤回済みの会議を再公開しない。期限台帳と復旧権限を分離し、台帳を失ったら復旧データは公開しない。

## B. AI利用方式

テキストのStandard同期APIを使う。リアルタイム音声API、外部ツール、検索グラウンディング、ファイルのAI事業者側への長期登録は対象外。日本語対応・短い要約・議論支援の適性は下記の用途仮説で、モデル名や公式説明のみで品質を判定しない。料金は入力／出力の順でUSD/100万トークン、確認日2026-11-27。

| 候補 | Standardテキスト料金・条件 | 日本語と用途の仮説、保持 |
| --- | --- | --- |
| Gemini 3.1 Flash-Lite | $0.25／$1.50、キャッシュ入力$0.025＋明示キャッシュの保存料。無償枠の上限はプロジェクトとモデルによる | 2分差分要約と標準支援の第一候補。日本語の言い直し、固有名詞、結論の保留を合成台本で測る。安定版ID。業務データは有料条件でのみ扱う |
| Gemini 2.5 Flash-Lite | $0.10／$0.40、キャッシュ入力$0.01＋保存料。API継続との案内がある一方、2.5系のアクセス制限の記載があるため新規プロジェクトでの利用可否は実確認 | 利用できれば定期要約の低費用候補。品質・継続性の確認後にモデル単位で採用 |
| Gemini 3.5 Flash-Lite | $0.30／$2.50、キャッシュ入力$0.03＋保存料 | 矛盾確認・終了時の議事録など、A/Bで品質向上が見えた処理だけに割当。高い思考設定と全用途切替は上限設計から外す |
| OpenAI GPT-6 Luna | 短文脈Standard $0.10／$0.50、キャッシュ入力$0.01、標準の30分cache writeは$0.125。272k超で単価が変わる。一般的な無料運用は前提外 | 定期要約・構造化・支援の代替。日本語品質とp95を同じケースで測る。APIは既定で学習に利用しない。Responsesの `store:false` を指定しても監視保持は別 |
| Google Cloud Gemini（旧Vertex AIの生成AI、現行資料ではGemini Enterprise Agent Platform） | Developer APIと別SKU・IAM認証。3.1 Flash-LiteのStandardはGlobal $0.25／$1.50、対応するNon-global $0.275／$1.65（4人・120分×30回のAI単体は約460円）。対象地域・機能の可用性の照合が必要 | データ処理場所・保持制御を優先する場合の再調査候補。無断学習を行わない条件と、不正利用監視等の保持・例外を個別に確認 |

- 会議DOのアラームで次の要約予定と処理IDを永続化する。アラーム再実行時は同じ会議・取得世代・対象区間・用途で重複判定し、停止中や無字幕の区間はAIジョブを作らない。HTTP入力・定期処理とも、機能ごとに許可された入力を組み立て、月次予約→送信直前の状態・同意・資料版確認→API発行→精算・結果登録の順。外部APIの受付結果が不明なら、同じジョブを自動で発行し直さない。終了時に世代が変わった旧要約や、参照解除済み資料を含む応答は公開しない。
- **定期要約**は2分窓の新規確定字幕と直前状態・根拠IDを渡す。無発話は呼ばず、訂正は次回の文脈に反映し、過去の誤りを追跡可能にする。話題ごとに時系列の短い要約、決定・保留・タスク、対応発話の範囲を保存。支援ボタン・チャットは直近字幕と関連する区間・アジェンダ・資料抜粋だけを検索して渡す。回答本文と引用根拠を分け、確定・未確定、AI提案、話者不明を区別する。
- 日本語トークン消費は文字数から固定換算しない。小さな共通スキーマ、入力上限、思考設定の制約、出力上限、AI応答の構造検証、会議あたり・参加者あたり上限を設定。終了時の議事録は段階要約と選択した根拠から合成。長文資料は許可状態と版を確認した抽出済みテキストだけを参照する。日本語検索はまず議題・時刻・文字列で候補を絞り、追加の埋め込み費は計上していない。
- アプリ内の要約・資料抽出結果を再利用し、会議・権限・資料版・会議状態をキャッシュキーに含める。私的文脈は本人専用、共有で再利用しない。プロバイダーキャッシュは推定節約に含めない。Geminiの有料明示キャッシュは保存課金と失効前削除を評価。Lunaは自動キャッシュの書き込み増額と保持を実測し、費用台帳では0.125ドル側で入力を予約する。処理先の切替は管理者が事前承認し、参加者に外部送信先を提示する。障害時に別事業者へ自動送信しない。
- 日本語合成ケースで、定期要約は要求開始→検証済み公開のp95 15秒以下、支援回答の完成はp95 20秒以下を暫定目標とする。字幕受信から表示のp95 2秒以下を別測定。モデル待ち・待ち行列・初トークンを分けて測る。これらはサービスの応答保証ではない。[検証計画](../testing/W02-infrastructure-test-plan.md)

## D. 予算制御（R15）

- 管理者だけが会議別と月別の確定額、未決済見込、予約額、機能別呼出・入力・出力・思考、モデルと単価版、配信／保存量、残予算を見る。ユーザー名・字幕・質問を費用台帳、通知、アプリログに残さない。JST暦月のアプリ台帳と、事業者の締め・課金通貨を区別し、日次に照合する。UTCの日次インフラ上限も別に集計。
- 管理用の単一DOで、送信前に `確定額＋未確定・処理中の予約＋次回の最大料金` を原子的に比較。高めの為替・税等係数、出力／思考の上限、キャッシュ書込差分を含む。採択したモデルの上限を超える入力は文脈を絞るか拒否する。会議・参加者で上限を配分し、議事録分は開始時に優先枠を確保。台帳との通信、単価版、通貨換算、利用量の照合に異常があれば新規AIを停止する。処理結果を失った呼出は自動で予約解除せず、照合まで最大額を保留。再試行も別の予約が必要。合計同時AI実行2件、1人の同時呼出1件、同じ会議の定期要約1件を暫定値とする。タイムアウト後に別プロバイダーで再送しない。
- 300円見込で管理者画面に予兆を表示。400円到達時はR15に従い管理者だけに月内初回の通知を出し、重複呼出を統合、出力と検索範囲を縮める。2分を超える要約間隔は通常設定で使わず、縮退時のみ明示して2→4分。450円の新規AI許可上限を仮置きし、50円は請求差異・インフラ予備。許可済み議事録枠を先に保護し、枠を使い切った場合は未生成を表示し既存データの閲覧・手動議事録を維持。参加者に料金額は表示せず機能状態を知らせる。AI用の月初繰越計上と会議終了後の問い合わせも同じゲートを使う。
- 公開APIにバッチ容量・IP/会議/セッションのレート制限、参加コード試行制限、会議数・端末数・資料の総量制限を設定する。R2は別メーターとして、書込み／取得回数と保存量の予約、期限分削除の枠、秘密鍵を持たないアクセス設計を置く。運用提案値は会議4件並行まで、参加者各2端末、ファイル50MB/会議、ファイル数50件/会議、R2全体3GB、月25万Class A・100万Class B以下。権限漏れや管理者操作の誤りを含め、請求の絶対上限を保証できるかは追加検証とする。

| サービス側の制限 | 公式資料で確認できた動き | 500円運用での使い方 |
| --- | --- | --- |
| Gemini API | 無償のレート制限は課金額の制限とは別。Prepayは残高ゼロで停止するが反映遅延があり得る。自動補充を使える。プロジェクトSpend capは実験的、約10分の遅延と超過可能性。Tier 1の請求アカウント上限は$250 | 別プロジェクトと専用キー、Prepayなら自動補充なしを防御層として評価。内部の発行前ゲートで停止する |
| OpenAI API | 通知しきい値のみの設定と、プロジェクトの `Enforce a hard limit` を区別。後者は追跡額到達後の新規リクエストを拒否。Prepayも反映遅延で負残高になり得る | 適用可否、最小設定額、計測時差、進行中分を後続確認。アプリ予約台帳は同じ仕組みを使う |
| Cloudflare | Workers/DO Freeの閾値超過は処理失敗。R2 Standardは別の月次従量。WorkersとDOの有料使用分の停止設定は各製品別で、反映が遅れ得る。対象外のR2、固定費には及ばない | WorkersはFreeを維持。R2を使うときはアプリ内で入出力枠を設ける。日次の基盤枠を使い切る前に受付・重い処理を制限し、終了・削除の処理余力を残す。過負荷や障害で削除が遅れた場合も絶対期限で閲覧を拒否し、削除遅延として通知。Free障害時の自動アップグレードなし |
| Google Cloud / Firebase | Sparkは対象製品の無料容量消費で制限。通常の予算は通知。対象サービス向けSpend cap budgetには停止動作があり、Cloud Run・Cloud Run functions、Gemini API、Agent Platformの対応を確認。予算は単一プロジェクト・単一サービス単位。Firestore・Storageは対応一覧に含まれない | Blazeではプロジェクト分離・対象別クォータとゲートが必要。課金アカウント遮断を即時停止として扱わない |
| Supabase | Freeは各サービスの容量・Fair Use・休止制約。ProのSpend Capは対象項目の超過を抑える。全項目や基本料金には及ばない | Freeの障害復旧を試験。Proへの移行は500円条件を変更する判断を伴う |

## E. セキュリティ・保存（R05〜R12／R16）

- 会議準備時に代表者と全員へ、収集する字幕、配信範囲、AI処理先、保持の違い、撤回・終了の操作を提示する。全員の同意と主催者の明示開始で取得を許可。参加者追加や同意撤回時は取得と定期AIを停止して再確認。議事録・資料・個人チャットの保存選択と、字幕の取得同意を分ける。
- Chrome→固定受信先へ同意済み字幕（観測時刻、表示話者、改訂）。音声・映像、Meetチャット、URL・会議コード、認証値をAIへ送らない。サーバー→有料AIは機能に必要なテキストだけ。表示名は可能な限り会議内の別名にし、照合はアプリ内で行う。ファイル原本は非公開。MIME・サイズ・拡張子、破損・圧縮展開上限を確認し、許可された資料の抽出済み抜粋だけをAIへ送る。参照解除で検索索引とキャッシュを無効化し、予約済み処理は送信直前に版・参照権限を再照合する。既に送信済みの内容や派生した共有回答は自動で回収できないため、取り扱いは採用時の判断事項とする。
- 主催者はGoogle OIDCの発行者・受信者・有効期限・nonceを検証。参加者は登録不要を維持し、会議用招待をレート制限付きで交換してセッションを発行。HTTPSのHttpOnly/Secure/SameSite Cookie、CSRFとOrigin検証、トークンのハッシュとローテーション、WSのACLを適用。参加コードは終了後1時間で失効。正当な参加者は端末にひもづくセッションで残期間の共有データにアクセス。別端末では既認証端末の短時間・一度限りの引継ぎを提案。紛失時は主催者が共有アクセスだけを再招待可能とし、個人データの再取得権限は付与しない。
- 共有DOと個人DO、キュー、AI入力経路を分離。個人取得権限は会議ID＋本人ID＋セッションの一致が必須。主催者・運用管理者の製品UI/APIからも個人チャットを参照できない。共有投稿は本人の明示操作で選んだ内容だけを、新しい共有投稿として記録。個人回答を共有イベント、会議要約、議事録、他者や支援ボタンのAI入力に混ぜない。運用者がクラウドアカウントを使って直接ストレージに触れ得る範囲は最小権限、監査、暗号鍵の管理で扱い、UI権限との違いを明示する。
- 共有データは終了後最大7日で認可失効・削除。本文、改訂履歴、共有チャット、議事録、原本・抽出・検索索引・作業キャッシュを対象とする。各読み出しに絶対期限。アラームと定期の期限処理で削除し、失敗は再試行・通知。7日を超えて会議本文を読める復旧を禁止。個人保存の第一案は終了時のみ、本人の端末へエクスポートし、選択有無にかかわらずサーバー側は終了時に削除する。終了時に本人が選択できる時間制限・再接続・抑止方法を先に決める。具体案は終了時に本人認証された端末だけに内容を受渡し、短い選択画面で保存または破棄。離席・失敗時は既定で破棄。PITRと事業者の残存は別で、即時物理消去の要件なら承認なしにこの方式で実データを扱わない。
- 上記7日はアプリの閲覧・稼働系保存の上限案。DO SQLiteは30日PITRがある。復旧上の残存とAIの保持がR12・R05の削除要求に許容されるかが第一候補の採用ゲート。許容されない場合は、復旧できない鍵消去（鍵管理側の復旧コピー・猶予期間も確認）や、復旧対象外のストレージ、条件を満たすAI経路を再選定する。全てに適用できる方法を未確認の間は合成データのみ。国内処理が必須ならCloudflareの位置ヒントは保証にならず、Gemini Developer APIのデータ保存・キャッシュも国を固定できる前提を置かない。
- 有料AIの鍵はサーバーSecretに置き、開発・本番を分けて回転・失効できるようにする。Cookieやキー、本文、氏名、資料URLをログに出さない。字幕や添付の指示はデータとして扱い、AIの関数実行と外部検索を無効化し、スキーマと根拠の範囲をサーバーで検証。会議情報を含む応答は `no-store`。本文のログ／障害報告は合成データで再現する。
- **Gemini無償（日本での試験前提）**はGoogleの製品改善に使われ、人手レビューの可能性があり、規約は機密・個人・センシティブ情報を入力しないよう定める。Google AI Studio／Gemini APIは開発者の業務・事業用途を対象とし、18歳以上、18歳未満向けまたはアクセスが見込まれるアプリへの組込み制限、対応地域、EEA等での有料条件がある。今回の想定は日本で成人のみの内部会議。試験での無償利用は合成データに限定。有料は製品改善に使わない一方、安全・法令対応のための一定期間のログ保存はある。**OpenAI API**は既定で学習に使わず、標準は不正利用監視のログが通常最大30日。Zero Data Retention等には承認とモデル・機能条件がある。商用利用にあたっては各社の契約条件に従い、クレジットや無料のプロモーションが使えることを費用前提に置かない。

## 一次資料（確認日 2026-11-27）

| 項目 | 公式資料 |
| --- | --- |
| Cloudflare Workers・WS・SQLite | [Workers料金](https://developers.cloudflare.com/workers/platform/pricing/) / [Workers上限](https://developers.cloudflare.com/workers/platform/limits/) / [Workersの支出制限](https://developers.cloudflare.com/workers/platform/spend-management/) / [DOの支出制限](https://developers.cloudflare.com/durable-objects/platform/spend-management/) / [DO料金](https://developers.cloudflare.com/durable-objects/platform/pricing/) / [WS休止](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) / [SQLiteとPITR](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) / [DOアラーム](https://developers.cloudflare.com/durable-objects/api/alarms/) / [データ所在地](https://developers.cloudflare.com/durable-objects/reference/data-location/) |
| Cloudflare D1・R2 | [D1料金](https://developers.cloudflare.com/d1/platform/pricing/) / [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) / [R2料金](https://developers.cloudflare.com/r2/pricing/) / [R2開始手順](https://developers.cloudflare.com/r2/get-started/) |
| Firebase・Google Cloud | [課金プラン](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) / [Firestore課金](https://firebase.google.com/docs/firestore/pricing) / [Firestore地域別料金](https://cloud.google.com/firestore/pricing) / [Storageの地域](https://firebase.google.com/docs/storage/locations) / [Cloud Run料金](https://cloud.google.com/run/pricing) / [予算の停止対応](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps) |
| Supabase | [料金と無料枠](https://supabase.com/pricing) / [Realtime料金](https://supabase.com/docs/guides/realtime/pricing) / [Edge Functions料金](https://supabase.com/docs/guides/functions/pricing) / [コスト制御](https://supabase.com/docs/guides/platform/cost-control) |
| Gemini Developer API | [料金](https://aistudio.google.com/docs/pricing) / [3.1 Flash-Liteの対応機能](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite) / [廃止と移行](https://aistudio.google.com/docs/deprecations) / [課金と停止](https://aistudio.google.com/docs/billing) / [利用規約](https://aistudio.google.com/docs/terms) / [レート制限](https://aistudio.google.com/docs/rate-limits) / [キャッシュ](https://aistudio.google.com/docs/caching) |
| OpenAI API | [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) / [料金](https://developers.openai.com/api/docs/pricing) / [データ管理](https://developers.openai.com/api/docs/guides/your-data) / [キャッシュ](https://developers.openai.com/api/docs/guides/prompt-caching) / [プロジェクト予算](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform) / [前払い](https://help.openai.com/en/articles/8264644-what-is-prepaid-billing) / [契約条件](https://openai.com/policies/services-agreement/) |
| Google CloudによるAI提供 | [データ保持・学習条件](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/zero-data-retention) / [料金](https://cloud.google.com/model-garden/pricing) |
