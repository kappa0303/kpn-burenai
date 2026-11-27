# Phase 1 への引き継ぎ

Phase 0 の入口は [開発ガイド](../development/mvp-p0.md)。固定版 [W06 開発計画](https://github.com/kappa0303/kpn-burenai/blob/c1257ad988fe23604699df551b3c06f9e2c405a3/docs/handover/W06-development-plan.md) の Phase 1 順序に従う。

1. レビュー済み Phase 0 を基点に、Auth Emulator・Firestore Emulator 上で会議作成、待機、本人・招待・Cookie/CSRF の境界を実装する。ブラウザの DB 直接アクセス拒否を維持し、Admin 経由でもサーバー認可を再検証する。
2. 会議状態・同意版・取得世代・リースをトランザクションで管理し、認可済み字幕受信・冪等 ACK と期限を組み込む。現在の字幕投影は合成試験用のメモリ参照モデル。永続化・保持上限・競合制御は後続。
3. 個人 API を別経路にし、共有型・ロガー・同期から個人本文を隔離する。期限/削除台帳と整数予算予約を実装し、W06 I01〜I05/I10 の否定・競合試験を追加する。

Firestore 統合と Phase 0 のレビューを受入基点とする。合成契約を使った作業は先行可能。実クラウド、実会議、外部AI、利用者試験は別承認・別検証。W06 の保持解釈、事業者契約、地域・費用・有用性ゲートは未確定。

## Phase 0 検証記録

- Node 24.22.3 でロックファイルから導入し、lint・typecheck・単体13件・Web/API build を確認。開発 Web 経由で API の正常応答と no-store を確認。実プロジェクトの環境変数を指定すると、ビルド済み API も起動を拒否した。
- Auth Emulator の統合1件成功。Cloud の継承 ADC は起動ガードで拒否されることを確認し、試験プロセスだけで除外した。Firestore Emulator の公開 JAR URL が HTTP 403 のため起動できず、Firestore の拒否Rulesと seed/reset の統合試験1件は未実行。CI に Auth と Firestore の統合ジョブを追加。
- PR #3 の固定コミットを隔離ディレクトリへ展開して従来27件が全成功。PR #3 のソース・CI ともに変更していない。
- npm audit は開発依存込みで中程度14パッケージ、高・重大0件。実行依存のみで0件。中程度の報告は Firebase CLI とその推移依存に限られ、開発・CI 用として記録。CLI の旧版へのダウングレードは選ばず、esbuild は修正版に更新した。ライセンスの宣言を走査し、構造化された MIT 宣言と fuzzy の README、valid-url の MIT 条文も個別確認。ビルドへの依存物は無断再配布しない。
- 自己レビューでは、Firebase CLI への環境継承、固定された demo と URL、管理トークンのテスト分離、HTTP応答・ログ、世代/期限の拒否、個人カナリアの混入、既存PR差分を確認した。アプリ動作と OS 全体のネットワーク隔離は別の検証項目。
