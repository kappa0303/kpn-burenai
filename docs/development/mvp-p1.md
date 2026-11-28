# Phase 1 ローカル会議基盤

Node.js 22.13 以上、Java 21、npm。対象は Phase 0 の固定コミット 6597ce31dd7db7a22f7ecb1bc48aa9aa0397cce9。参照した [PR #1〜#8](https://github.com/kappa0303/kpn-burenai/pulls) のうち、W06 は c1257ad、W05 は c7d05b0、拡張0.4.0は 5ac1b6d。Phase 1 は合成専用です。

## 開発手順

    npm ci --ignore-scripts
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run test:emulator:auth
    npm run test:emulator

別端末で npm run emulators、npm run emulator:seed:core、npm run dev:api と npm run dev:web を使用します。seed は Auth Emulator に host@example.invalid、host-two@example.invalid（主催者）、operator@example.invalid（運用者）を作ります。試験パスワードは scripts/seed-p1.ts の合成値です。Web にはヘルス表示のみ、操作は下記 API または自動テストを使用します。クラウドから継承した ADC があるときは対象のコマンドだけ env -u GOOGLE_APPLICATION_CREDENTIALS を付けます。実認証情報、実字幕、実プロジェクトを使いません。

## API

成功は JSON 200。エラーは固定コードのみ（400 入力、401 資格、403 権限、404 未公開・不明、409 競合、410 失効、413 サイズ、429 制限、503 保存先障害）。全応答 no-store。ブラウザ POST は Content-Type: application/json と Origin: http://127.0.0.1:5173 が必要。Cookie 発行以降の変更操作では応答で受けた csrf を X-CSRF-Token として送ります。URL の roomId、memberId は認可のキーで、資格を与えません。

| ルート | 入力と権限 |
| --- | --- |
| POST /api/auth/login | email, password。固定の合成許可リストと Auth Emulator によるパスワード検証。セッション Cookie と csrf |
| POST /api/auth/logout | 主催者または運用者本人のセッションを失効 |
| POST /api/rooms | 主催者。title, opId → roomId, invite |
| POST /api/join | roomId, code, displayName → 新しい待機 memberId、Cookie、csrf |
| POST /api/rooms/:id/reconnect | 空オブジェクトと既存 Cookie。対象会議で確認した本人の csrf を更新。元の期限は維持 |
| GET /api/rooms/:id/status | 主催者と参加者本人。待機中は待機表示のみ。主催者だけ参加承認一覧 |
| GET /api/rooms/:id/snapshot | 所有主催者または承認済み参加者。会議状態と世代別字幕の最新改訂 |
| GET /api/rooms/:id/sync?after= | 上記と同じ認可。roomId:連番、履歴外は snapshotRequired。状態と字幕改訂を返す |
| POST /api/rooms/:id/:action | opId, expectedVersion, data。主催者専用は settings（title）、invite（空）、approve/revoke（memberId）、designate（memberId、nullで主催者）、state（action）、pair（key）、delete（空）。consent は本人（version, accept）、explain は指定担当者（version, confirmed:true）、leave は参加者本人（空） |
| POST /api/capture/:id/claim | generation、使い捨てのペアリング資格、署名 → 短期資格と sessionId |
| POST /api/capture/:id/lease または rotate | generation, sessionId、短期資格と署名。rotate は旧資格を失効し新資格を発行 |
| POST /api/capture/:id/batch | generation, sessionId, events、短期資格と署名 → ACK・新規保存数・欠損区間 |
| GET /api/admin/budget | 運用者専用。集計・警告・停止状態だけ |
| POST /api/admin/budget/reserve または settle | 運用者専用の合成台帳操作。予約は id, maximum, purpose, rateVersion。精算は id, outcome, actual |
| POST /api/admin/deletion/:id | 運用者専用。削除要求済みまたは期限境界を迎えた処理を一度進め、消去を照合 |

ローカル Cookie は host-only、HttpOnly、SameSite=Strict、Path=/api、8時間。再接続は同じ端末 Cookie が必要。招待・表示名から復元しない。HTTPS 化時は Secure、最小スコープ、本番 Origin、短いセッションとローテーション、実 OAuth/失効伝播、プロキシ配下の信頼境界を再設計する。ローカル OS 上で Emulator の管理口を触れるプロセスは信頼境界内。Cookie の名前はポートを区別しないため専用開発プロファイルを使う。

## 会議状態、受信、データモデル

prepared → 明示 start → active → pause → paused → resume → active。prepared、active、paused から end で ended。削除要求で quarantined。開始・再開に全承認者と主催者本人の現行同意および指定担当者の説明確認を要求。承認・参加資格の失効・同意撤回・担当変更で版を上げ停止。開始・再開で新しい世代。停止後の新規イベントを拒否。状態・保存・ACK は Firestore Emulator トランザクション。競合では再読込して再検査する。メモリ版は単体テスト専用。

- rooms/{id} に共有行、改訂、連番受領記録、世代、招待のハッシュ、少数の同席者、変更履歴、操作記録を保持。ledgers/{id} はアクセス期限、世代、削除状態を保持し、欠落や世代不一致で遮断。sessions/{digest} に主催者・運用者の期限付き資格を保持。参加者の資格は会議内でハッシュ管理。control/budget に金額・予約状態の集計元を保持。
- Cookie・CSRF・招待・字幕資格の生値と署名秘密鍵は保存しない。会議IDと招待コードはオペレーションと秘密セッションに拘束した HMAC で発行し、招待照合はハッシュを使う。試行は会議全体で1分8回、APIでも発信元と操作別に制限する。
- 取得資格は1世代1セッション。取得リクエストの Ed25519 署名は POST、固定パス、資格ハッシュ、受信した UTF-8 本文のハッシュ、時刻、nonce に拘束。Cookie や Origin のある送信は拒否。使い捨て発行60秒、書込資格2分、リース20秒（更新目安10秒）、署名時刻差15秒。署名クライアントは scripts/synthetic-capture.ts。実拡張への接続は後続。
- 字幕の構造と4KiB本文制限は Phase 0 契約を再利用。本文ワイヤー64KiB、最大300イベント。最新行と改訂履歴を分離。同じ内容の連番は ACK だけ再返却できる。期限内の旧/停止セッションでも保存済みと一致する場合だけ再ACKし、新規受理しない。新しい nonce で再試行し、同一署名の再生は拒否。バッチ内の異内容、順序矛盾、他会議を検出したらバッチ全体を破棄。
- 制御更新分の余裕を確保するため、会議集約の新規字幕保存は550KBで拒否。参加者16件、世代セッション32件、変更履歴200件、冪等操作履歴256件。履歴を過ぎた同期はスナップショットを再取得。上限と保持方針は合成環境向けで、実機耐久の前に見直す。

## 予算・削除・個人の境界

予算は JST 月、整数マイクロ円。400円で運用者向け警告、450円で新規予約を制限、議事録枠15円、目標500円は設計上の予備を含む。未精算最大額は月跨ぎで保持し、既知利用額は予約月で精算。未送信と利用不明を区別し、不明からの単純解放を拒否する。実 AI や請求アラートは接続しない。

終了時刻を一度だけ記録し、招待は終了+1h、共有は終了+7dの境界で失効。事前期限は作成から24h。論理期限台帳に削除予約時刻を保持し、削除処理前に遮断。現在の削除対象は会議集約（字幕、改訂、資格、カーソル、操作履歴を含む）。再試行と照合を行い、すでに消去された場合も成功。墓標を残し、台帳欠落や削除済みデータの復元時は公開を拒否する。削除処理は運用者による roomId 指定。自動列挙・スケジューラ、端末Cookieの一括掃除、事業者コピーの扱いは後続。

個人用 API は予約済みで本文を読み取る前に拒否する。個人本文を格納するコレクション、管理表示、共有変更、ログは存在しない。Phase 3 は端末メモリと個人専用サービスから開始し、共有入力構築器に参照口を追加しない。

## 要求対応

| 要求 | この工程 |
| --- | --- |
| R01 | 署名・世代・リース・バッチ上限・改訂・冪等ACK・欠損 |
| R02–R04 | 共有同期の土台。話題・支援・議題の機能は後続 |
| R05–R09 | 個人境界・共有同期、資料拒否。チャット、根拠検証、議事録は後続 |
| R10–R12 | 会議状態、同意、認証・権限、期限遮断と削除ジョブ |
| R13–R14 | P0 Mock と画面の土台。実 AI と参加者画面は後続 |
| R15–R16 | 予算競合、本文非ログ、全面拒否 Rules、ローカル限定 |

[技術判断・セキュリティレビュー](../decisions/mvp-p1-core.md) · [Phase 2・Phase 3 への引き継ぎ](../handover/mvp-p2-p3.md)
