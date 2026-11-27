# W01-P 次工程への引き継ぎ

- 実装・試験・操作手順は [prototypes/w01-p](../../prototypes/w01-p/README.md)。自動試験のワークフローは `.github/workflows/w01-p.yml`。
- 要求の対応、試験結果、実機の計測方法は [検証記録](../testing/W01-P-caption-validation.md)。代替案と制約は [設計判断](../decisions/W01-P-local-caption-prototype.md)。
- 次工程はユーザーによる合成台本を使った Meet 実機検証。候補 DOM 属性の存在、日本語 UI、ポップアップの権限と操作、話者・遅延・欠損・同一ノード再利用・表示履歴、停止／再開、外部送信ゼロ、120分での安定動作を確認する。Google Meet と実 Chrome 拡張を組み合わせた動作は未検証。
- DOM 属性の差異は `meet-dom.js` で扱う。観測記録から合成 DOM を更新する場合は、会議コード・実人名・本文・画面キャプチャをコミットしない。条件別の合格結果、規約・配布方式・保守負担を確認してから採用を判断する。
- 配送・再送・受信側認証は別工程。停止確認後の受理拒否・世代・冪等性と、R05/R08/R11/R15/R16 の分離・認証・予算の条件を別途検証する。

## W01-P2

既存 [PR #3](https://github.com/kappa0303/kpn-burenai/pull/3) の作業ブランチに改善を追加。[品質監査](../testing/W01-P2-quality-audit.md)と[段階別ガイド](../testing/W01-P2-meet-guide.md)を使用し、検証用 ZIP を受け取ったら一人での短時間試験から始める。試験結果が揃うまで方式は検証候補。

## W01-P3

初回の Windows Chrome / Meet では、字幕表示は成功し拡張の取得は `unknown-layout` で開始できなかった。0.3.0 では安全停止を保ったまま構造診断と同意の明示再試行を追加した。[初回実機結果と再検証手順](../testing/W01-P3-meet-retest.md)の一人試験で構造 JSON を得てから、現行 DOM への適合を判断する。
