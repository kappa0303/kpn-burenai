# 本番配備・削除対策の手順と保留条件

2026-12-02。対象 `kpn-burenai`、PR #32。これは所有者が後続工程で実施するための手順であり、今回のAPI有効化・鍵発行・予算変更・リソース作成・デプロイを許可するものではない。実会議開始は下記の削除条件を満たすまで保留する。

## 事前に完了が報告された内容

所有者はBlaze、500円予算通知、対象9 API有効化、Firestore作成、Firebase Authenticationのメール／パスワード設定を報告済み。Codexから設定値や実動作は直接確認できない。未検証を理由に再作成・再有効化しない。既存上限はCloud Run 150円、Developer API 0円、Vertex AI 250円、Functions 0円と報告されている。

## Cloud Shell 読取確認

スマートフォンで既存のCloud Shellを開き、`~/kpn-burenai-work` が対象ブランチでローカル変更なしであることを確認した後、以下で最新版へ追従し、読み取りのみの確認を行う。`git pull` はローカル作業コピーの更新でありクラウド設定を変更しない。

```bash
git -C ~/kpn-burenai-work status --short --branch
git -C ~/kpn-burenai-work pull --ff-only
bash ~/kpn-burenai-work/scripts/production-preflight.sh
```

このスクリプトは有効API名、DB名、TTLポリシー、Cloud Run・Schedulerの名前／状態を読み取る。出力に秘密値を含めない設計だが、Cloud Shell全体の画面にはアカウント情報等が見える場合がある。認証鍵やメールアドレスをチャットに貼らない。未認証・権限不足・実行エラーを成功扱いしない。

## 本番前の必須条件

1. 所有者は既存のサービス別支出上限をDeveloper API 250円、Vertex AI 0円へ切り替える。Cloud Run 150円、その他100円、Functions 0円は方針どおり確認。予算通知と支出上限は異なり、処理中・固定費・遅延により総額500円を保証しない。
2. 必要APIは事前確認で不足した場合のみ所有者が有効化する。専用のGemini認証鍵を所有者が発行し、サービスアカウントとAPI制限を確認して、標準出力・履歴・GitHubへ秘密値を出さない方法でCloud Runのサーバー側秘密管理に登録する。Cloud Runには専用の最小権限主体を設定し、認証済み主催者・運用者のUIDを別々に安全に設定する。キーの具体的な投入コマンドは実際の秘密管理方式・権限・回転方法が確定するまで提示しない。
3. Firestoreの直接クライアント拒否ルール、東京のDB、バックアップ/PITR/復旧コピー、TTL対象と有効化完了を確認。TTLはcollection group `rooms`、`meetingai`、`minutes`、`captionsplit`、`sessions` の `ttlExpireAt` を対象とする候補。適用には時間差と課金があり、既存文書には自動的に期限が付かない。事前に合成データ・実際の構成とバックフィルを検証し、期限前削除や削除台帳の消失がないことを確認する。`ledgers` と費用台帳はTTL対象にしない。
4. Cloud Runのrequest課金、min instances 0、適切なmax instances、タイムアウト・同時数、最小IAM、デプロイ主体と安全なロールバックを決める。`KPN_RETENTION_SCHEDULE_VERIFIED` 等の起動フラグは申告であり、実際に検証するまではyesとしない。
5. Schedulerによる認証付き定期削除とエラー監視を整える。ただしSchedulerがCloud Runを呼ぶだけでは、Cloud Run上限・障害時に削除できない。Cloud Run Jobsも同一Cloud Run上限の影響を受け、Functionsも停止・課金境界を別途確認する必要がある。TTLのみは期限に厳密に間に合わない。独立した削除実行・全対象照合・障害通知・復旧／再試行方法を、費用と権限を含め別途確定・合成検証する。独立実行主体が未構築の現状では本番利用しない。
6. Cloud Monitoringの可用性・Scheduler失敗通知、処理期限超過の監視、通知先を設定し、疑似失敗で通知する。監視には本文・参加コード・認証情報・署名済みURLを含めない。Cloud Runのヘルス監視だけでは削除完了は証明できず、Cloud Run上の管理画面も停止中は閲覧できない。スイープのページ位置はプロセスメモリにあり、停止／再起動を繰り返す環境で先頭50件以降を継続処理できる保証はないため、永続カーソルまたは期限索引での処理・テストが必要。
7. 上記の安全条件・費用見積・合成試験を通した固定コミットでCloud Runを配備し、動作・権限・料金・削除を検証した後にのみ既存 `kpn-burenai.web.app` のHostingを書き換える。現行の `firebase.production.json` は `/api/**` を `kpn-burenai-api` の東京リージョンに転送する。事前にバックアップ対象のHostingリリースとロールバック手順を確認する。危険なフラグを強制して起動する汎用デプロイスクリプトは用意しない。
8. 別途許可された段階で合成データだけの実Gemini接続試験を行い、トークン数・思考・料金・429・認証失効・非公開データ分離・ログを確認する。実AIへの接続は今回実施していない。

## 費用・補助TTLの制約

期限前にTTLを発火させると7日間の利用可能期間を独断で短縮するため採用しない。終了前の文書は作成時の既存有効期限＋7日を安全側のTTLとする。最終的な終了時刻によっては終了＋7日を超える。終了後に更新された文書は確定した終了＋7日を設定する。TTLは各子文書で設定されるが、更新されない既存文書・キー不整合・実装外の将来コレクションは対象外。TTL遅延、ポリシー反映遅延、バックアップやプロバイダ内部記録は別問題。TTL削除は課金対象で、会議・字幕の文書数、追加Firestore読取とScheduler/監視費用を実測して予備費に含める。[TTL](https://cloud.google.com/firestore/native/docs/ttl) · [Firestore料金](https://cloud.google.com/firestore/pricing) · [Cloud Run支出上限](https://cloud.google.com/run/docs/configuring/billing-settings)
