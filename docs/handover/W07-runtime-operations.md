# W07 調査引き継ぎ

2026-11-28 JST。実装固定点 `9fa7245320d63a8bd3f698e3da56d2e229a005ce`、作業ブランチ `research/w07-runtime-cost-and-compliance`。[実装ドラフト PR #16](https://github.com/kappa0303/kpn-burenai/pull/16) のheadをPRの比較元とし、調査書だけをレビュー可能にする。

| 成果物 | 担当が確認する内容 |
| --- | --- |
| [公式料金](../research/W07-official-rates.md) | 適用SKU・通貨・無料枠・日次境界。Firestore地域SKUとHostingの公式資料差は利用アカウントで解消。 |
| [モデルと80条件](../research/W07-runtime-cost-model.md)／[CSV](../research/W07-cost-matrix.csv) | 価格感応度と実装差。現行1秒走査の料金・状態遷移、差分・再接続、台帳の見直し。 |
| [AIと契約](../research/W07-ai-and-data.md) | 地域とデータ分類。東京3.8の従量条件、米国Auth、最大90日監視、同意と7日の承認。 |
| [移行判断](../decisions/W07-runtime-migration.md) | 検証環境、初期設定、削除、撤去、運営引継ぎ、設計改善。 |

参照した先行成果物の正式版は [W02 PR #2・7ad3dec](https://github.com/kappa0303/kpn-burenai/tree/7ad3deca56dffe852541e5d4b3ffeb7e58717551)、[W03 PR #5・f9df2fb](https://github.com/kappa0303/kpn-burenai/tree/f9df2fb1b165e189fe661fc866c5fd5640218ad0)、[W04 PR #4・adb1eef](https://github.com/kappa0303/kpn-burenai/tree/adb1eef53ae558b18cf69db0c707cef9262dd87d)、[W06 PR #6・c1257ad](https://github.com/kappa0303/kpn-burenai/tree/c1257ad988fe23604699df551b3c06f9e2c405a3)。仕様は[基本要求](../requirements/initial-spec.md)。固定実装の[計測](../testing/mvp-p5b-cost.md)、[端末計画](../testing/mvp-p5b-device.md)、[統合判断](../decisions/mvp-p5b-integration.md)、[引き継ぎ](mvp-p5b.md)を利用した。

| 要求 | 次工程で残す合成検証の証拠 |
| --- | --- |
| R01/R10 | 停止と撤回の前後に何件受理したか、署名・世代・ACK、3/4人の実時間計測、モバイル再接続。 |
| R02–R09/R13 | 支援10機能と議事録の根拠、モデルID・地域・思考込み実トークン、個人経路の分離、資料許可境界。 |
| R11/R12/R16 | 本人と主催者の分離、1時間招待と7日期限、漏えい対策、削除完了と復旧隔離、データ契約・全参加者の承認。 |
| R15 | 集中と分散、無会議・終了直後・7日境界、課金SKUの差、月跨ぎ予算予約、縮退時にも維持する削除原資。 |

検証済みは80条件の一意性、P5Bの2,628,420論理読の再現、費目合計と低・高の整合性、GitHub保存済みCSVの再生成一致。実機、実AI、Google Cloud固有の請求・アカウント設定は未検証。今回の変更範囲は調査資料。最初の実装はイベント駆動の期限・議事録・要約処理と認可を先に独立検証し、続いてAおよび承認済みBで合成の請求・遅延を測る。
