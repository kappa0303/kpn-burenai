# Phase 2からPhase 3へのUI接続

`apps/web/src/ai.ts` の `MeetingAi` は画面が要求する非同期インターフェース。 `Meeting` の `createAdapter` から会議単位で差し替える。既定はローカルMock。パスはW06を参考にした候補で、Phase 1に実装済みのルートは開発文書に記載した会議制御のみ。

全メソッドに `Request`（`requestId` とローカルの `AbortSignal`）を渡す。`AbortSignal` はクライアントのキャンセル用途。変更は同一OriginでCookie／CSRFを用い、サーバーで本人、会議、状態、世代、期限を再検証する。共通のエラーは未認証・権限不足・失効・競合・一時障害。質問系の結果は `queued`、`running`、`ready`、`insufficient`、`failed`、`budget`、`stopped`、`expired` に対応する。

| 機能 | 入力 → 出力（Request共通） | スコープ・冪等性 | 接続候補・未実装 |
| --- | --- | --- | --- |
| タイムライン | 会議 → `Timeline`（話題ID・版・根拠ID・時刻・現在ID） | 承認済み会議の読取。訂正時は旧根拠を再公開しない | GET `/rooms/:id/timeline`、または認可済み同期イベント。差分、復帰区間、根拠失効 |
| アジェンダ読取 | 会議 → `AgendaItem[]` | 承認済み会議の読取 | GET `/rooms/:id/agenda`。共有配信、版 |
| アジェンダ更新 | `AgendaItem` → 更新後一覧 | 許可された編集者、同一操作IDで重複排除、版競合 | POST `/rooms/:id/agenda`。expectedVersion、人確認の記録、競合時の再取得 |
| 支援 | `Feature` → `Answer` | 共有入力・本人出力。requestIdによる発行重複防止 | POST `/rooms/:id/support`。予算予約、ジョブ取得 |
| 個人質問 | 現在の `question` → `Answer` | 本人専用。本文や履歴で重複判定せず、揮発資格・操作IDで境界を設ける | 専用POST `/rooms/:id/private`。Phase 1では本文を読む前に拒否。個人専用サービス、認可済み共有根拠 |
| 共有質問 | `question` → `SharedPost` | 承認済み会議。投稿IDとAI発行を別に冪等化 | POST `/rooms/:id/shared`。本人性はCookieから判定し、Mock用 `author` は送らない。参加者間の反映を追加 |
| 明示共有 | 編集・確認済み `text` → `SharedPost` | 承認済み会議の新規投稿。操作IDの再送で二重投稿を防ぐ | POST `/rooms/:id/share`。個人履歴・スレッドID・根拠・Mock用authorを送らない |
| 根拠 | `id`, `scope` → `Evidence\|undefined` | 共有・本人をサーバーで認可する読取。改訂・失効を解決 | GET `/rooms/:id/evidence/:id` または個人専用読み取り。根拠IDは版付きにする。個人本文はURLへ入れない |
| 議事録状態 | Phase 1 の `endedAt` → `Minutes` | 終了後の承認済み読取、確認更新は独立した冪等操作 | GET `/rooms/:id/minutes`。生成、編集、確認権限、版、期限はPhase 4 |

## 統合手順

1. Phase 1基点を共通にし、Phase 2とPhase 3のPRを別々にレビューする。Phase 2は `apps/api`、`packages/contracts`、`packages/ai-mock`、既存拡張を変更していない。
2. Phase 3の認可・AIジョブ型、操作IDの再送範囲、共有配信方法、AIエラー、根拠の版と失効を表の候補と突き合わせる。Phase 1は単一Cookie、最新現行状態、会議ID付きカーソルを返す。AIレコードを同じカーソルに追加する場合は待機者・失効・期限・表示停止の回帰を確認する。
3. P1会議接続のCSRFとライフサイクルを利用する接続アダプターを追加する。個人の入力と共有入力は別インターフェース・別認可。共有投稿はサーバー発行のIDで反映し、他ブラウザへの配信が通った箇所のMock表記を更新する。
4. 発行直前と出力公開直前に状態・同意・世代・権限・期限を確認する。停止・中断・再接続中に以前の結果が表示されないこと、共有根拠の再取得で個人根拠に届かないこと、明示共有の本文が単独の投稿になることを二端末で確認する。
5. 将来の共通変更候補は、CSRFを安全に引き渡す仕組み、担当者本人フラグ、停止理由、共有イベント、議題・根拠の版、失効と保存選択の契約。Phase 2で共通コードは変更していないため、現時点の競合範囲は次工程が同じWeb・引き継ぎ文書・UIテストを編集する場合に限られる。
