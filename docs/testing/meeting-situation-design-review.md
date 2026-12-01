# 会議状況設計案の検証記録

2026-12-01。対象は文書と独立した固定合成UIモックのみ。main `83a9de5`、参照 PR #28 `70cc870`。実装機能・実AI・実Meet・課金の検証ではない。

- 基本要求、既存の文脈・予算・認可・データ取扱記録、および PR #28 を読み、事実と提案を区別した。
- [6つの合成会議シナリオ](../research/meeting-situation/scenarios.md)について時系列発言・期待状態・6画面の表示を記述した。期待値は未実行の仮説。
- [独立モック](../research/meeting-situation/mockups.html)をChromiumで1440×900と390×844で表示し、6画面の描画と横スクロールなしを確認。カメラ例は480×270（PC）／366×206（モバイル）の仮定枠で、実Meetのタイルではない。固定要素の見た目のみで、ボタン・AIは動作しない。
- [PC画像](../research/meeting-situation/mockups-desktop.png)／[スマートフォン画像](../research/meeting-situation/mockups-mobile.png)。以前の[16:9／4:3比較](../research/meeting-situation/camera-aspect-evaluation.md)は別紙へ保存した。
- 実施していない: AI品質評価、認可・削除の新実装、実端末・Meet・OBS、圧縮後の可読性、課金計測。合格とは扱わない。
