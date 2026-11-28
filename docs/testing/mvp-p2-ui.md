# Phase 2 検証

基点 `ecfaed52a59ed8c0788f40bc0451c67ac8f17429`。Node 24.22.3、Java 21、Chromiumで実施。

| 実行 | 結果 |
| --- | --- |
| `npm ci --ignore-scripts` | 成功 |
| `npm run lint`、`npm run typecheck`、`npm run build` | 成功 |
| `npm test` | 31件成功、うちUI 6件 |
| `npm run test:emulator:auth` | 2件成功 |
| `npm run test:emulator` | Firestore Emulator v1.22.0の公式JAR配布先への接続がHTTP 403で遮断され、試験は未実行 |
| `python tests/ui/meeting.py` | 成功。Chromium合成テスト。Phase 1実HTTPルートとメモリストアを使い、主催者・参加者を別コンテキストで検証 |

## ブラウザ試験の再現

1. ループバックで `npm run dev:web` と `node --import tsx tests/ui/server.ts` を別々に起動する。試験用BFFはPhase 1と同じポートを占有するので通常BFFは停止した状態で実施する。
2. Playwright for PythonとChromiumが入った環境で `python tests/ui/meeting.py`。既定のChromiumパスは `/usr/bin/chromium`。`KPN_CHROMIUM` で変更できる。
3. `KPN_UI_SCREENSHOTS` を指定すると390px・1280pxの合成会議画面を保存する。

会議作成、招待にコードを含めないこと、承認と開始拒否条件、承認後のsnapshot、差分要求、会議開始・一時停止・再開・終了・削除、ネットワーク断・再接続、入力・履歴分離、編集した本文だけの明示共有、別資格による役割変更、会議切替、個人の保存期限、AI利用制限、10支援、320・375・390・768・1280pxの横方向のはみ出しと列構成、キーボードによるタブ移動と見出しフォーカスを検証。UI単体試験は字幕改訂の置換、重複・旧版の破棄、カーソル期限切れからのsnapshot、話題の更新・追加・再訪、共有投稿に個人根拠を添付しないことを検証する。

## 確認範囲

ブラウザで実HTTPを利用したが、Firestore永続化との組み合わせは公式JARの取得制約で未検証。物理端末でのスリープ・OS共有・クリップボード選択・スクリーンリーダー読み上げ、実Meet字幕、外部AI、複数環境での性能は未検証。共有チャット／議題／議事録の参加者間の配信はMockの対象外。
