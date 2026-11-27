# W06 技術判断・費用・保存（提案）
2026-11-28 JST。開発はFirebase Emulator + Mock、実運用はHosting/Auth/Firestore/Cloud Runを候補。Cloudflareの30日PITRと7日要件、二重開発の負担から代替へ。Firebaseも物理消去保証なし。東京の各サービス・モデル可用性は契約前確認。個人は非永続、別実行境界。R05/R12/R16が満たせなければ実運用不可。
## 公式資料再確認（2026-11-28）
- https://firebase.google.com/docs/firestore/pricing および https://firebase.google.com/docs/firestore/quotas : Standard無料枠50,000読/日、20,000書/日、20,000削除/日。TTL/PITR等別課金。
- https://cloud.google.com/run/pricing : リクエスト課金、外向き通信別。地域・アカウントの共有枠は実測。
- https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/ : 30日PITR。https://developers.cloudflare.com/durable-objects/platform/pricing/ : 無料枠・従量条件。
- https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing : 取得したStandard表では3.1 Flash-Lite Global 入力0.25/出力1.50 USD/百万、Non-global 0.275/1.65。Priorityは別。検索結果に異なる価格表示もあり、契約前に同じSKU・モード・地域を再照合必須。
- https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/zero-data-retention および https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/abuse-monitoring : 監視ログ条件・免除は個別確認。ZDRを自動保証しない。
- https://docs.cloud.google.com/storage/docs/soft-delete : 0で無効化可、既定7日。https://firebase.google.com/docs/firestore/pitr : PITR設定。Developer API保持55日はW03報告値、今回独立確認未完。
## 共通費用モデル
W04を基準: D分、P人。A=ceil(D/2), S=ceil(D/20), H=ceil(D/30), M=P*H。I=1400A+3200S+2800(H+M)+6000、O=180A+450(S+H+M)+1000。月N回、円=N*(I*pI+O*pO)/1e6*FX*1.15+B。Bは基盤・資料・削除等。3.1標準、160円/USD、4人、基盤無料枠内の例。行は分、列は月回数4/8/16/20/30、Non-global 円（小数丸め）。
30分: 17.9 / 35.8 / 71.6 / 89.6 / 134.3
60分: 32.2 / 64.4 / 128.8 / 161.0 / 241.5
90分: 47.7 / 95.4 / 190.7 / 238.4 / 357.6
120分: 62.0 / 123.9 / 247.9 / 309.9 / 464.8
3人はM=3H。GlobalはNon-global÷1.1。180円ならAI額×1.125。120分×30のGlobal約423、Non-global約465。W03の約460はW02の旧議事録枠、同条件化すると約465。W02資料満額のFirebase配信約127円を足すと約592円、抽出0.20円/会議とOCR5頁1.38円/会議（W04仮定）を足せば約639円。資料なしMVP優先。Cloudflare無料枠内B=0は仮定、Paid固定$5は予算外。Cloud Run通信、Firestore読み書き・削除、Hosting、ログ、Scheduler、認証、IAM/鍵等の見積は利用アカウントと地域確定後。Bをゼロ保証しない。
## 予算
整数マイクロ円、JST月を仮採用。確定＋未確定予約＋基盤見込＋終了枠＋今回最大を原子的に比較。400円管理者のみ通知。450円で新規AI受付停止候補、予約済み議事録のみ許可。OCR→再生成→定期間隔→支援/チャットを縮退。月跨ぎ未確定持越し、価格版を予約に固定。予算枠不足時は手動議事録。クラウドアラートは強制停止ではない。基盤の削除枠は別に確保。実請求未検証。
## 保存判断
選択A: 7日で利用不可・稼働データ消去、限定復旧履歴/事業者保持を明示（推奨検討、未承認）。B: 7日で復号不能を実証、鍵と外部AIも対応。C: 全コピー7日物理消去（現候補で保証未確認、外部送信なしへ縮退）。いずれも独自にR12変更しない。個人端末メモリの終了時保存、5分窓は承認候補。端末移行で個人履歴消失を説明。主催者/管理画面から不可、特権運用者/AI事業者まで絶対保証しない。
終了トランザクションでendedAt固定、codeExpiry=+1h、sharedExpiry=+7d、世代失効、議事録outbox、削除outbox。期限一致で拒否、延長なし。期限台帳別保管、欠落時隔離。明示削除は原本・改訂・派生・索引・キャッシュ・ジョブ・資格を列挙、再試行/確認、削除障害はアクセス封鎖と通知。Firestore TTLだけに依存しない。PITR/backup/export無効候補、Storage追加時soft delete/versioning無効、復旧は隔離して台帳照合。放置はリース満了停止、未開始24h、稼働4h、無操作60分、通知後24h隔離案は承認待ち。物理消去と稼働削除を別記録。
