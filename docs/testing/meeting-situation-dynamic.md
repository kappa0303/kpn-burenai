# 動的モック検証記録

2026-12-01。対象は PR #29 の `2638cdf` に基づく独立モック。画面や情報モデルは採用未確定。

Chromium ヘッドレス（実ブラウザエンジン、実機ではない）で 390×844 と 1440×900 を確認。各幅でシナリオ6件、前後移動、6画面比較、誤認識と欠損表示、4:3を320×180タイルに収める寸法、4倍速での進行・一時停止、リセット、ページ全体の横はみ出し、JavaScript例外なしを自動検証。スクリーンショットは `docs/research/meeting-situation/dynamic/screenshots/`。4:3は幅240×高さ180の表示領域。途中で390pxの横はみ出しとタイル内の過小文字を発見し、修正後に再検証した。

検証コマンド：`python3 -m http.server 4180 --bind 127.0.0.1 --directory docs/research/meeting-situation/dynamic` の別プロセス起動後、Playwright Pythonと `/usr/bin/chromium` がある環境で `python3 docs/research/meeting-situation/dynamic/browser-check.py`。自動検証は特定のシナリオ・条件に限り、全操作・全画面・視認性の保証ではない。

固定シナリオと同一オリジンの静的ファイル以外に依存しない。CSPは `connect-src 'none'` で通信を禁止するが、外部への通信試行を伴う負試験は未実施。個人質問・認証・実AI・保存・別端末同期はモックに実装されていない。Meetの実機、圧縮、異なる端末の物理サイズ、利用者評価、網羅的な長文や多数論点、AI精度、実運用費用は未検証。
