# Phase 5C 試験証跡・要件対応・バックログ

固定対象は `9fa7245320d63a8bd3f698e3da56d2e229a005ce`。以下は2026-11-28に独立実行した結果。ローカルAPIとデモプロジェクトのEmulatorを使用。実データ、鍵、外部AI、クラウドへの会議データ通信は使用していない。

## 実施結果

| 実行 | 結果 |
| --- | --- |
| `npm ci --no-audit --no-fund`、拡張側の `npm ci` | ロックファイルから導入。Node 24.22.3、Java 21 |
| `npm run lint`、`npm run typecheck`、`npm run build` | 成功。WebビルドにZodのPUREアノテーション警告 |
| `npm test` | 81件成功。既存77件と独立追加4件。120分相当の加速試験を含む |
| `node --import tsx tests/phase-five-c.test.ts` | 個人質問・回答のカナリア分離、同一文面改訂・月跨ぎ上限の現状再現、固定時計で2サービスの定期ジョブ単一予約・単一呼出し、計4件成功 |
| `npm run test:emulator:auth` | 2件成功、合成資格と主催者・運用者の経路 |
| `npm run test:emulator` | Firestore v1.22.0 JARの取得時点で停止。配布URLへのHEADはHTTP 403。Firestore依存の試験は未実行 |
| `python tests/ui/meeting.py` | ローカルWeb/APIとChromium 156.0.8078.79で成功。主催者・別プロファイルの参加者、同期、個人分離、期限、5画面幅 |
| `npm test --prefix prototypes/w01-p` | 38件成功。DOM合成fixture、Ed25519、ACK喪失、送信上限、停止、再起動条件を含む |
| `tests/ui/run-extension.sh memory --participants 4` | システムChromiumでMV3 service workerの検出待ちがタイムアウトし、拡張デバッグ設定を補った再試行も同じ結果。Playwright用Chromiumの取得もHTTP 403。接続済みMV3の判定は保留 |
| `bash prototypes/w01-p/scripts/package-extension.sh /tmp/kpn-p5c-extension.zip` | 再生成・構成確認成功。今回のZIP SHA-256は `dee7d8293437e8e607b63f941797c217a5afe442b00804b68f6b3c4de9bd6836`。ZIPの時刻・環境をまたぐ同一ハッシュは未確認 |
| `npm audit --json`、`npm audit --omit=dev --json`、拡張側 `npm audit --json` | ルート開発依存に中程度14件、ルート本番依存と拡張側0件。npm監査は公開アドバイザリの時点観測。すべての依存ライセンス、配布義務、SBOMは未確認 |

120分相当のメモリ試験は3人で1,532件、4人で2,012件の受領を照合し、意図しない欠損・重複は両方ゼロ。各59回の要約実行を記録した。これは今回のメモリ試験値で、Firestoreの書込み特性や実時間の遅延を示すものではない。

Q-01とQ-02の試験は現状の不具合を固定する特性試験。修正時は[受入条件](findings.md)に沿って期待値を変更する。追加の個人試験は書き込みを観測するストアラッパーを用いた単一プロセス試験。ブラウザ試験・HTTP試験は既存のものを独立に再実行した。ログは件数・コードの確認に使い、合成資格や本文を保存成果物に含めない。

## R01〜R16対応表

| 要件 | 照合先 | 合成実行・未確認 |
| --- | --- | --- |
| R01 字幕 | `captions.ts`、`caption-storage.ts`、`store.ts`、拡張 | 連番、改訂、欠損、逆順、ACK、ページ・加速耐久を回帰。Firestore・実Meetは保留 |
| R02 タイムライン | `ai-context.ts`、`ai-shared.ts`、`ai-state.ts` | 周期・差分・引用・二重予約を確認。Q-01、Q-03 |
| R03 支援 | `ai-shared.ts`、`meeting.tsx` | 10種のMock回帰。実品質は未検証 |
| R04 アジェンダ | `ai-shared.ts`、`connected-ai.ts` | 人の確定・版・古い根拠を回帰。実利用の評価待ち |
| R05 個人チャット | `ai-private.ts`、`core/http.ts`、`meeting.tsx` | 質問と回答の別カナリア、共有、画面、期限を確認。IAM・端末OS未検証 |
| R06 共有チャット | `ai-shared.ts`、`connected-ai.ts` | 共有質問、投稿者表示、明示投稿、再接続を回帰 |
| R07 根拠 | `ai-gate.ts`、`ai-context.ts` | 旧版拒否、構造化、架空引用のMock回帰。Q-01 |
| R08 資料 | W03文書、W06API、Phase 5B引き継ぎ | 添付・抽出・参照許可は既知の対象外。実ファイル未使用 |
| R09 議事録 | `minutes.ts`、`meeting.tsx` | 下書き、編集、TXT/MD、個人除外。S-01 |
| R10 会議状態 | `rooms.ts`、`core/http.ts` | 同意・停止・再開・終了を回帰。実環境の停止競合待ち |
| R11 権限 | `security.ts`、`rooms.ts`、`core/http.ts` | Auth Emulator、役割、待機、別会議、端末Bearer。TLS・本人継続認証・分散制限待ち |
| R12 保存 | `lifecycle.ts`、`rooms.ts` | 論理期限と分割削除をメモリで確認。独立復旧・物理保持、S-03 |
| R13 AI | `packages/contracts/src/ai.ts`、`packages/ai-mock` | Mockで用途別呼出しと構造。実Provider未搭載、接続なし |
| R14 UI | `apps/web/src`、`tests/ui/meeting.py` | 5画面幅で実行。物理スマホ、読み上げ、入力とLAN試験待ち |
| R15 費用 | `lifecycle.ts`、`ai-gate.ts`、Phase 5B費用入力 | 警告、同時予約、拒否と未知精算。Q-02、S-02。クラウド総請求未検証 |
| R16 安全 | W03/W06、認可・署名・個人・送信・期限の各ゲート | 合成で確認した範囲はセキュリティ報告書。実境界とProvider条件が残る |

## 不足試験と未解決バックログ

| ID | 出所・先行条件 | 確認すべき結果 |
| --- | --- | --- |
| T01 | 新規 S-01、外部接続前 | 固定時計で議事録予約・配送・公開と撤回・期限・削除の先後を入れ替える。無許可呼出し・公開ゼロ |
| T02 | 新規 Q-01/Q-03、合成Mock | 旧引用の非表示、新版の回復、バイト上限下の有効根拠・遅延と末尾カーソル |
| T03 | 新規 Q-02/S-02、合成台帳 | 過去件数、複数ワーカー、月跨ぎ、未知量と精算障害、運用者の権限・証跡。受入後に最新単価と非AI費を評価 |
| T04 | 既知、JAR調達／Java 21 | Firestore Emulatorで競合再試行、同時の停止・受理、新旧ページ間の訂正、ACKを含む原子的コミット、途中削除と復旧時の空照合 |
| T05 | 既知、対応Chromium／隔離端末 | Chromium MV3で3/4人、ACK喪失、再起動、古い資格、保護停止、送信先の観測。120分実時間、PCと物理スマホ、スリープ・回線断を別計測 |
| T06 | 既知、独立実行と管理権限設計 | 2個人・主催者・運用者の固有カナリアをAPI、DOM、ログ、監視、ストア、外部キャッシュで照合。共有実行主体の権限に個人サービス・ダンプを含めない |
| T07 | 既知の保持条件と新規S-03 | 台帳喪失・復旧の隔離、古い資格と本文の再公開防止、PITR・バックアップ、事業者内部保持、墓標と資格の期限回収 |
| T08 | 既知、製品仕様の決定 | R08資料許可の変更・派生物失効、期限内の終了後共有追加質問、他端末での本人継続認証 |
| T09 | 既知、W05観点 | スクリーンリーダー、フォーカス復帰、キーボードのみで公開確認、端末幅・拡大、通信遅延時の破棄と誤共有、復帰時の再認証 |
| T10 | 既知の環境継続性、O-01/O-02 | 独立ホストで手順とツールを検証。依存・ライセンスの棚卸し、環境変数と鍵管理、CIとリリース、運用者の停止・隔離復旧訓練 |

優先順位と修正担当用指示は[指摘一覧](findings.md)、有効化の条件は[移行判定](security.md#段階別判定)を参照。
