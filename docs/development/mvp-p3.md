# Phase 3 API と Phase 2 接続

対象は Phase 1 の `ecfaed52a59ed8c0788f40bc0451c67ac8f17429`。合成データと Mock を使う。ブラウザは Phase 1 と同じ Cookie を送る。POST では `Content-Type: application/json`、`Origin: http://127.0.0.1:5173`、`X-CSRF-Token` を送る。GET に Origin がある場合も同一 Origin を要求する。成功は 200、応答は `Cache-Control: no-store`。主催者は自室のみ。参加者は承認済みの本人のみ。運用者は会議用 API を使えない。

以下のパスは `/api/rooms/{roomId}` の後ろに続く。POST の入力型と回答の共通型は `packages/contracts/src/ai.ts` にある。

| メソッドとパス | 入力 | 応答と権限 |
| --- | --- | --- |
| GET /timeline | なし | `cursor, version, title, currentTopicId, topics, summary, candidates, agenda, gaps, processed`。共有。話題の区間は独立ID、観測時刻、世代、根拠を持つ |
| GET /agenda | なし | `cursor, version, items`。共有 |
| POST /agenda | `MeetingAgendaInput` | `version`。主催者。作成は `expectedVersion:0`、編集は項目版と `agendaId`。準備中にも利用可能 |
| POST /support | `MeetingSupportInput` | `status, jobId?, answer?, confirmed?, reason?`。実行者本人。会議中のみ |
| POST /private | `PrivateQuestionInput` | `PrivateMeetingAnswer`。本人への同期応答のみ。会議中のみ |
| GET /shared | なし | `cursor, version, messages`。共有 |
| POST /shared | `SharedQuestionInput` | `jobId, status, reason?`。共有質問を登録。検証済み回答を履歴に反映。会議中のみ |
| POST /share | `ExplicitShareInput` | `version`。会議中に選択したテキストだけを共有 |
| POST /evidence | `MeetingEvidence` | `ref, text, speakerDisplayName, observedAt`。許可済み共有字幕の現行確定候補から UTF-16 範囲を取得 |
| GET /ai-job?id=… | `jobId` | `jobId, status, reason`。起動者本人。個人質問のジョブ閲覧経路は設けない |
| GET /ai-limits | なし | `periodicSeconds, maxPerMinute, highLoadAllowed, regenerationAllowed, stopped`。参加者には利用可否のみ |

## JSON 例

支援と個人質問は別のルートを使う。

```json
{"requestId":"support-123","function":"recap"}
```

```json
{"requestId":"question-456","question":"会場はどこですか？"}
```

```json
{"status":"ok","scope":"private","requestId":"question-456","certainty":"insufficient","topic":null,"items":[]}
```

共有質問、明示共有、事前議題のリクエスト例。

```json
{"requestId":"shared-789","text":"会場を確認できますか？"}
```

```json
{"opId":"share-789","selectedText":"会場は現地で確認します。","confirmation":"all-participants"}
```

```json
{"opId":"agenda-789","expectedVersion":0,"title":"会場","status":"pending","topicIds":[],"conclusion":null,"refs":[]}
```

```json
{"jobId":"synthetic-id","status":"complete"}
```

```json
{"cursor":"room:8","version":2,"messages":[{"id":"synthetic-id","version":2,"author":"合成話者","kind":"question","text":"会場を確認できますか？","answer":null,"needsReview":true}]}
```

根拠参照例。値はレスポンスに含まれる現行版をそのまま使う。表示名と時刻は字幕の観測値。話者不明時は `null`。

```json
{"roomId":"room","sessionId":"capture","eventId":"line","revision":4,"seq":9,"span":{"start":0,"end":6}}
```

```json
{"error":"conflict"}
```

## 同期と失効

1. Phase 1 の `GET /snapshot` と必要な Phase 3 のビューを取得する。各ビューは、取得時点の会議カーソルを持つ。
2. Phase 1 の `GET /sync?after=room:連番` をポーリングする。`kind:"ai"` があれば Phase 3 の表示中ビューを再取得する。`kind:"caption"` でも根拠改訂により派生物が失効するので、表示中の該当ビューを更新する。
3. `snapshotRequired:true` の場合は両方を再読込する。字幕カーソルは AI ビュー取得のために先に進めない。AI ビューの `version` と議題項目版は会議操作の `expectedVersion` から独立している。
4. 401 はセッション再確認、403 は待機・資格や状態の表示更新、409 は版の再取得、410 は会議データと端末メモリの破棄、429 は利用枠または保存容量の表示、503 は一時障害として扱う。400 は入力不正、404 は未公開・対象なし、413 は要求過大。任意のタイミングで個人質問や支援を自動再送しない。
5. `needsReview` の項目は根拠の確認を促す。訂正された共有回答と要約は `null` になる。 `certainty:"insufficient"` は根拠不足で、空リストを「決定が存在しない」と解釈しない。字幕欠損は `sessionId, generation, from, to` の範囲。
6. 個人履歴は端末メモリのみ。再質問は現在の質問だけを送る。主催者や運用者も読み戻せない。明示共有では選択テキストのプレビューと公開先「会議の全員」の確認を表示し、その一文だけ送信する。
7. 共有質問は `requestId`、議題と明示共有は `opId` を再利用すると、同一入力に対する再生成や二重投稿を抑止する。異入力は409。支援の回答は初回の同期応答のみ。個人の重複抑止は端末セッション単位の短期メモリで、同じIDを受理済みの場合は409。
8. 終了後の追加質問は purpose 承認と本人継続認証の契約が確定するまで拒否する。通常の共有履歴は Phase 1 の期限と本人資格の範囲で読める。

## 支援の機能値

`recap`（ここまでの整理）、`gaps`（抜け漏れ）、`unresolved`（未解決）、`perspective`（別の視点）、`ideas`（アイデア）、`next-topic`（次の議題）、`contradictions`（矛盾）、`decisions`（決定）、`tasks`（宿題）、`wrap-up`（終了前）。出力の `kind` で引用、候補、提案を区別する。人が確認した決定は `status:"confirmed"` の議題で表し、AI 候補は独立表示する。

## W06・統合差分

W06 の支援、個人、共有、議題、明示共有のパスは維持した。認証と状態操作は Phase 1 のログイン、操作包絡、署名パスを使う。同期は既存の status/snapshot/sync と `ai` の変更種別、および追加のビューへ分けた。Phase 2 と統合する際は `kind` の分岐、再読込、操作版の区別、確認 UI とエラー処理を確認する。競合候補は API のルーター、共通型のエクスポート、CI と API 文書。Phase 3 は Legacy Phase 0 AI 型を維持し、Phase 2 ブランチと Web 画面には変更を加えていない。
