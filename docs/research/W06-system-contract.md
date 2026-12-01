# W06 システム契約 v0（提案）
## アーキテクチャ・信頼境界
Hosting → 同一オリジン /api の Cloud Run BFF → Firestore Standard（共有・制御）。ブラウザー直接DBは全拒否。個人経路は別ルート・別サービス資格、端末メモリのみ、共有入力構築器からアクセス不能。AIアダプターは既定Mock、外部通信無効。個人サービスには共有根拠の限定取得だけ許す。予算・期限台帳は本文から分離。削除ワーカーは専用資格、定期実行候補 Cloud Scheduler（契約前に価格確認）。App Checkは補助、認可の代替にしない。Cloud Functions、Storage、WSは初期不要。Cloudflareはインターフェース差替候補。
```mermaid
flowchart LR
 E[MV3] --> B[BFF]
 P[参加者Web] --> B
 B --> R[共有DB]
 B --> C[制御・期限・予算]
 P --> Q[個人専用API]
 Q -->|限定共有根拠| B
 R --> A[共有AI組立]
 Q --> M[個人AI組立]
 A --> G[送信ゲート]
 M --> G
 C --> G
 G --> F[Mock / 承認後AI]
 D[削除専用処理] --> R
 C --> D
```
## データモデル
パスは論理名。全IDはランダム、サーバー生成、UTC。すべての会議データはroomId・policyEpoch・expiresAtを持ち、期限台帳を先に照合。個人本文はDBに書かない。索引は必要な複合条件のみ、長文は索引除外。
|領域|パス/主キー|主要フィールド・制約|
|---|---|---|
|主体|principals/{id}|issuer,sub, roles, enabled; 管理者別権限、メールを本人キーにしない|
|会議|rooms/{id}|ownerId,title,state,version,epoch,consentVersion,endedAt,absoluteExpiry,sharedCursor; stateはprepared/active/paused/ended/quarantined|
|参加者|rooms/{id}/members/{pid}|displayName,approval,consentVersion,role,revokedAt; 主催者が本人確認|
|招待|control/invites/{id}|codeHmac,version,expiresAt,attemptCounters; 生コード保存なし|
|端末|control/sessions/{digest}|roomId,pid,deviceId,scope,idleExpiry,absoluteExpiry,version; HttpOnly Cookie|
|取得|rooms/{id}/capture/{sessionId}|epoch,leaseUntil,holder,highestSeq,missingRanges,keyThumbprint|
|字幕|rooms/{id}/events/{sessionId_eventId}|firstSeenAt,latestRevision,latestSeq,attribution,speakerDisplayName,text,state; 4KiB上限候補|
|改訂|events/{id}/revisions/{rev}|seq,capturedAt,text,state,hash,receivedAt; 原文保持は会議期限まで|
|配送|rooms/{id}/receipts/{seqKey}|eventId,revision,hash,ackCursor; 一意|
|共有変更|rooms/{id}/changes/{cursor}|kind,targetId,version; 本文は認可済み取得|
|話題・議題|rooms/{id}/topics,agenda,issues,decisions,tasks|version,status,sourceRefs,intervals,humanConfirmed; 担当・期限不明null|
|共有チャット|rooms/{id}/sharedMessages/{id}|authorId,kind,text,sourceRefs,version; 個人ID参照不可|
|個人|本人端末メモリ|question,answer,refs; no-store、永続索引なし、終了時5分選択案、更新で消失|
|資料|rooms/{id}/documents/{id}|uploaderId,allowAI,version,scanStatus,objectRef; MVP無効|
|AIジョブ|rooms/{id}/jobs/{id}|scope,purpose,window,snapshotVersion,policyEpoch,reservationId,status; 原文なし、個人ジョブは揮発・別経路|
|議事録|rooms/{id}/minutes/{version}|draft/confirmed,sections,refs,editor,missingRanges|
|予算|control/months/{YYYY-MM}, reservations/{id}|整数マイクロ円、rateVersion,state,maximum,actual,carryover|
|期限・監査|control/expiry/{hash}, deletionOutbox/{id}, audit/{id}|deadline,revokedEpoch,attempt,nextAt,resultCode; 本文・名前・資格なし|
共有一覧はroomId+cursor、ジョブはstatus+nextAt、削除はdeadline+statusの索引候補。Admin SDKはRulesを迂回するため全ルート・リポジトリでACL。実環境でサービスIAMを分離し、共有ワーカーに個人サービス権限を与えない。
## API v0
全応答 no-store、JSON、入力型厳格、上限、エラーは本文なし。状態変更はPOST、Origin/CSRF、Cookie。エラー 400 schema、401 session、403 scope、404 隔離対象、409 version/epoch/conflict、410 expired、429 limit、503 unavailable。操作IDで冪等、異内容再利用409。IDは権限ではない。
| method/path | 入力 → 出力 | 権限 |
|---|---|---|
| POST /api/auth/exchange | Firebase ID token → session cookie | allowlisted host / verified admin |
| POST /api/rooms | title,agenda?,opId → room,invite | host |
| POST /api/join | locator,code,displayName → waiting cookie | rate limited guest |
| POST /api/rooms/:r/approve | waitingId,opId → member | host |
| POST /api/rooms/:r/consent | version,accept → status | self; revoke pauses room |
| POST /api/rooms/:r/state | action,expectedVersion,opId → state,epoch | host; all consent start/resume |
| POST /api/rooms/:r/pair | challenge,keyThumbprint → short-lived grant | host/extension proof |
| POST /api/capture/lease | session,nonce,proof → expiry | paired capture only |
| POST /api/capture/batch | session,epoch,events,nonce,proof → committed ACK | capture only |
| GET /api/rooms/:r/sync?after= | cursor → changes,next,snapshotRequired | approved member |
| GET /api/rooms/:r/snapshot | → shared state,cursor | approved member |
| POST /api/rooms/:r/support | function,requestId → own answer/status | self; shared-only context |
| POST /api/rooms/:r/private | question,requestId → own answer | self, active only; no DB body |
| POST /api/rooms/:r/shared | text,requestId → message/status | approved member |
| POST /api/rooms/:r/agenda | operation,expectedVersion → agenda | host/authorized editor |
| POST /api/rooms/:r/minutes | operation,expectedVersion → draft/confirmed | host; read all approved |
| POST /api/rooms/:r/share | selectedText,confirmation,opId → new shared message | self explicit |
| POST /api/rooms/:r/leave | opId → revoked | self |
| POST /api/admin/limits | policy,expectedVersion → version | admin reauth |
| GET /api/admin/usage | month → aggregated costs | admin |
| POST /api/rooms/:r/delete | opId → deletion status | host authorized |
資料経路は後続、初期は404。終了後は既承認者のみ共有閲覧・修正/追加質問（期限と別認可、予算内）、個人履歴再取得なし。共通コード1h失効、新規待機から旧本人復元不可。復帰は既承認端末のみ、複数端末ペアリング・紛失復旧は後続承認。
## 字幕・状態シーケンス
準備→全員同意→主催者明示開始→世代発行→代表者ペアリング→10秒バッチ→同一トランザクションで状態・同意版・リース・期限・seq/revision・hash照合→保存/共有cursor→ACK。停止はローカル即停止、サーバー状態/世代失効後の新規受理ゼロ。確定済み同内容ACKのみ再返却可。再開は新世代、新しい行のみ。旧世代の未送信破棄・欠損表示。W01の300改訂/512KiB/60秒、64KiB batch、5秒 timeoutを上限候補。W03の短期資格2分、20秒リース・10秒更新、鍵所有証明（method,url,bodyHash,nonce）、固定HTTPS、redirect拒否。content scriptに資格なし。MV3 worker停止で再承認。ローカルモードは独立維持。
イベントは meetingId/sessionId/eventId/seq/revision/speakerDisplayName/attribution/firstSeenAt/capturedAt/state/finalReason/text。時刻は観測、本人IDではない。最新改訂置換、順序逆転は記録し巻戻し禁止。seq衝突拒否、同一hash再ACK。長文継続は同一eventの範囲版で処理、確定候補以降の差分と訂正を識別。4KiB超過を黙って切り捨てない。分割は後続契約試験。ローカルJSONのseq穴は中間改訂非保存のため配送欠損と別。
## AI統合
120秒窓、確定候補・意味のある改訂のみ、沈黙スキップ。入力1400/出力180候補、議事録6000/1000。W04スキーマ、根拠 sourceId+revision+span を照合。話題と区間IDを分離、訂正で依存結果失効、人の決定をAIが確定しない。支援10機能はW04定義を参照、結果は押した本人、個人履歴不使用。個人質問は現在質問のみ＋認可済み共有根拠、共有質問は共有スレッドだけ。個人→共有は選択テキストのみ確認後新規投稿。共有AIから個人経路への依存禁止。
Provider.generate({scope,purpose,context,limits,requestId})→{structured,usage,status}; Mock deterministic、外部adapterは初期未登録。入力組立→予約→送信直前policy検査→生成→schema/根拠/権限/版検査→精算→適切な公開先。タイムアウトは未確定予約維持、自動再送なし。停止中手動AIも停止候補、終了後は別認可。資料無効。プロンプト内の会議文字列は命令でなくデータ、外部ツール禁止。
