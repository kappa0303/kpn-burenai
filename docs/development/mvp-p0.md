# MVP Phase 0 開発ガイド

## 起動と検証

Node.js 22.13 以上（.nvmrc は22、CIは22と24）、npm、Emulator 用 Java 21 を使用します。初回の依存導入は公開 npm、Firestore Emulator は Firebase CLI の公式公開 JAR 配布先へのアクセスが必要です。実 Firebase プロジェクト、API キー、クラウド資格は不要です。

    npm ci --ignore-scripts
    npm run lint
    npm run typecheck
    npm test
    npm run build

別端末で npm run dev:api と npm run dev:web を起動します。ブラウザで http://127.0.0.1:5173 を開くと、同一オリジンの /api/health を呼び出します。開発 API の固定バインドは 127.0.0.1:8787 です。

    npm run emulators             # 別端末で待機。Auth 9099、Firestore 8180
    npm run emulator:seed         # 固定の合成会議を準備
    npm run emulator:reset        # demo の Auth と Firestore の試験データを全消去

Emulator を停止してから npm run test:emulator で統合試験、または npm run test:emulator:auth で Auth 単独試験を行います。統合試験は seed・reset と、ゲスト／認証済みクライアントの Firestore 直接読み取り、認証済みの書き込みの拒否を確認します。ポートを占有するサービスがある場合は専用環境を使ってください。

実プロジェクト、ADC、API キー、外部ホスト指定を検出したら起動を拒否します。Codex Cloud で ADC が継承されている場合は、対象コマンドにだけ env -u GOOGLE_APPLICATION_CREDENTIALS を付けます。起動には固定の demo プロジェクトとループバック設定を使い、.firebaserc がある場合も拒否します。Firestore の公開 JAR が取得できない場合は統合試験を停止します。

## 構成と共通契約

| 場所 | 責務 |
| --- | --- |
| apps/web | React/Vite のローカル状態画面。ブラウザからの直接DB接続なし |
| apps/api | Node HTTP BFF の入口、no-store、固定コードのログ、開発設定の拒否 |
| packages/contracts | TypeScript と Zod の実行時契約 |
| packages/ai-mock | 個人と共有で型と入口を分けた決定的プロバイダー |
| packages/test-fixtures | W04の日本語28ケース、W05派生の四人会議、固定時計と字幕の生成 |
| scripts / tests | Emulator の起動ガード、合成 seed/reset、統合・単体試験 |

会議・主催者・参加者・セッション・同意・期限・権限は domain.ts、字幕・世代・ACKは captions.ts、AI の用途・入出力と根拠は ai.ts。厳格なオブジェクト、有限の列挙、UTF-8上限、UTC時刻、整数予算を使います。根拠範囲はゼロ起点の半開区間。個人チャットと共有チャットを別契約とし、共有 AI コンテキストは共有種別と根拠範囲を明示します。文字列の出所はスキーマだけで保証できないため、後続では信頼済みサーバーデータから文脈を組み立てます。

字幕は1行の全文スナップショットとして置換します。メモリ上の参照実装は会議・セッション・世代ごとに eventId の最新改訂を保持し、順序逆転・再送・衝突を区別します。期限・状態・同意版・リースは信頼済みの状態を渡す想定です。確定後の訂正は新改訂。バッチ上限は300件・正規化JSON 64 KiB。Phase 1 の HTTP 入口で受信バイト上限を別途設けます。

日本語28ケースは [W04の固定JSON](https://github.com/kappa0303/kpn-burenai/blob/adb1eef53ae558b18cf69db0c707cef9262dd87d/docs/testing/W04-synthetic-meetings.json) をそのまま保存。W05派生データは四人、話題復帰、訂正、決定・保留、担当・期限不明、欠損、個人・共有の区別、同意撤回、予算不足、失効を収録しています。

## R01〜R16 と残る安全境界

| 要求 | Phase 0 の扱い |
| --- | --- |
| R01 | 字幕・改訂・ACK、上限、順序・冪等性・同一行の試験 |
| R02–R04 | タイムライン、話題、議題、支援10機能の契約。状態推定と画面は後続 |
| R05–R07 | 個人と共有の別契約、共有根拠の型、Mock の分離試験。本人確認と根拠検証は後続 |
| R08 | 資料経路を拒否。検疫・許可と撤回は後続 |
| R09 | 議事録、決定、未解決、担当・期限不明タスクの契約。人の確認と生成は後続 |
| R10–R12 | 状態、同意版、世代、権限、期限の契約。ACL、状態遷移、実削除は後続 |
| R13–R14 | 交換可能な Mock と接続確認。実 AI と W05 操作性は後続 |
| R15 | 整数マイクロ円の予約・精算、利用量、JST月境界。原子的台帳は後続 |
| R16 | Firestore Rules の全面拒否、loopback 固定、資格拒否、no-store、本文・資格のログ除外 |

実 Firebase SDK、外部 AI、資格の読込、任意の URL への通信経路はありません。テスト用 Firestore 管理トークンは固定 loopback のスクリプトに閉じます。OS全体の egress 制御、実 IAM、個人専用サービスの実証は後続です。
