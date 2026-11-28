# Phase 5B 統合判断とセキュリティ自己レビュー

基本要求 v0.1、未マージ PR #1〜#15、W03の認証・保持・脅威、W06の統合・予算、W05のスマホ・個人共有設計を参照した。Phase 4 `f576f0641e26aa616bd286ff9659ae90a284bec3` を共有起点とし、Phase 4A `978bf19b603d2794052353d3c9ff1842aacf5cc9` に Phase 5A `38f946ec4b7b707c913332bdbf5d5be8e14da7f3` をマージした。拡張0.4.0固定 `5ac1b6db70fabf32420f2e805f1284854887efd0` の差分は Phase 5A の祖先 `8c915a2` に取り込まれている。両コミットの安定patch-idと `prototypes/w01-p` のツリー一致を確認した。独立マージは `b1ad1dccf48bd0d6539f270376eb4d333b723087`。PR #13の GitHub 正本・固定コミットで再開・永続成果物の方針を適用した。[PR一覧](https://github.com/kappa0303/kpn-burenai/pulls?q=is%3Apr) · [PR #13](https://github.com/kappa0303/kpn-burenai/pull/13) · [W03](https://github.com/kappa0303/kpn-burenai/pull/5) · [W06](https://github.com/kappa0303/kpn-burenai/pull/6)

## 競合と整合性

| 対象 | 解決・影響 |
| --- | --- |
| `.github/workflows/mvp-p0.yml` | 唯一のテキスト競合。両ブランチと統合ブランチを push 対象に含めた。Node 22/24、Auth/Firestoreと120分相当容量、旧Web、MV3、拡張回帰とZIPを維持し、3/4人の Firestore+MV3 と独立耐久を追加 |
| `rooms.ts` | `capture.receipts` への参照を除去。会議・台帳・主体の認可後、現世代の `sequenceKey` の `highest` を主催者と担当者だけに返す。追加読取後も期限・主体を検証する。未受理・未開始時は `null` |
| `captions.ts`、`http.ts`、共通型 | `claim.consentVersion`、4パス、Ed25519、本文のUTF-8表現、全イベントの永続ACK、欠損応答を維持。phase移行フラグによる再同意を維持。UTF-8 BOMをそのままデコードして非JSONとして拒否し、受理可能な生バイト列のハッシュを照合 |
| 保存層・AI・削除 | 制御、最新字幕、受領文書内の改訂本文とACK、版順索引、連番・欠損、期限台帳・墓標を維持。受理・停止は制御と台帳を同一トランザクションで照合。削除は分割子文書と共有文書の空確認。AIは確定行の索引と現行根拠を使用 |
| `room.ts`、`meeting.tsx` | Web同期は status／50行ページ／差分APIのみ参照。版が変化しないときは差分を省く。終了・停止・非表示中の予算表示ポーリングを抑制し、サーバー側予算と状態認可は毎回行う |
| MV3 | 合成耐久台本と件数・遅延診断を追加したため 0.5.1。固定ループバック、CSP、権限、ローカルMeet取得、再起動で鍵消失・再ペアリングの境界を継承 |

## 実装担当者の自己レビュー

| 重大度 | 根拠・影響 | 対応・結果 |
| --- | --- | --- |
| High・実環境移行条件 | 現行CookieはループバックHTTPの host-only / HttpOnly / SameSite=Strict。Auth Emulator の合成ログインと8時間の主体セッションは実端末の認証・復旧・IAMを保証しない。OriginはブラウザPOSTで完全一致、CSRF照合、会議／役割／本人を毎回検査 | 本番認証とLAN公開は有効化不可。HTTPS、Secure Cookie、単一オリジン、主催者認証と端末失効、管理者の別経路、再認証とIAMを実証してから承認 |
| High・実環境移行条件 | 復旧コピーで会議データと同じ履歴の期限台帳を巻き戻す運用は不適切。エミュレータの墓標テストが証明する範囲は現行アプリ境界 | 独立台帳と隔離復旧、コピー台帳、PITR・バックアップ、事業者消去の条件を確定するまで実データを扱わない |
| High・実AI有効化条件 | 個人と共有に別Providerインターフェースと別ハンドラーがあり、個人本文は揮発処理。単一のローカルプロセス内の分離は実行主体・事業者・ログの分離を保証しない。AI料金・使用量はMock | 外部AI経路は無効。IAM・用途別経路・保持条件、入力最小化、予約と精算、遮断、構造化出力・引用の実証が必要 |
| 中 | 署名用UTF-8デコードで初期BOMが既定で除去され得た。元バイト列が変化する | BOMを保持し、パースで拒否。HTTP試験を追加 |
| 中 | 承認済み端末が正当に取得した本文は、ネット断中にサーバーから即時回収できない。Webは通信断で操作停止し、期限タイマーと認可応答で表示を破棄する | 端末の出力・ローカルアクセスと失効検出の境界を事前説明。端末をまたぐ実用認証の運用は次工程で判断 |
| 中 | `activeTab`＋`scripting`、ループバックへの host permission。Chromeのポートなし権限をCSP・固定URLで制限。合成モードが許す Chrome Origin は拡張形式の入力であり主体認証は鍵と資格 | Meet DOMはタブ内メモリと明示出力だけ。workerは同梱台本のみ。署名、nonce、Cookie拒否、redirect拒否、サービスワーカー再生成による停止を回帰 |
| 中 | Firebase Emulatorの `Bearer owner` と固定合成 seed はローカル専用。閉じた環境でのみ信頼できる | 固定demo project、ループバック、Firestoreルールの直接アクセス拒否、実環境変数による起動拒否を確認 |
| 中 | 本体の `npm audit` は開発依存14件。`firebase-tools` と推移依存を含む。High/Criticalなし。実行依存のみと拡張依存は0件 | 2026-11-28時点の npm 照合。自動一括変更はせず、固定ロックから検証し、更新候補はバックログ |
| 中 | 固定コードのログと本文を含まない診断。AI予算は400円警告、450円予約枠、議事録の留保。開発時のサーバー定期走査に未計量負荷が残る | 実予算は単価・地域・為替・請求粒度と実測による校正が必要 |

この確認は実装担当者による静的点検と合成回帰。独立監査と本番運用の判断は次工程。関連箇所と検証は [Phase 1](../development/mvp-p1.md) · [Phase 3](../development/mvp-p3.md) · [Phase 4](mvp-p4-integration.md) · [Phase 4A](mvp-p4a-caption-storage.md) · [Phase 5A](mvp-p5a-extension.md) · [Phase 5B 検証](../testing/mvp-p5b.md)。
