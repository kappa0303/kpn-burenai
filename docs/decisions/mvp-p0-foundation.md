# Phase 0 技術判断

W06の提案を基に TypeScript strict、npm workspaces、React/Vite、Firebase Auth/Firestore Emulator、Node HTTP、Mockを採用。Cloudflare と WebSocket は Phase 0 の二重実装を避けて延期。Node HTTP は Cloud Run 向け BFF の入口を想定する。現在は固定のローカルバインドで、Cloud Run の PORT、認証、IAM、デプロイ設定は後続。

W06との差分は、SDK の既定接続を避けるため Emulator 用スクリプトを固定 loopback の REST に限定した点。ブラウザから DB に接続せず、Firestore Rules は全面拒否。外部入力を実行時に保証するため Zod を採用。モノレポのソースを共有し、BFF は esbuild、Web は Vite でビルドする。共有 AI 契約はコンテキスト種別を明示し、個人用は現在質問のみを受ける。Mock は応答と異常の試験用で、W04の品質採点は後続。

固定参照は PR #1〜#7。W06 は c1257ad988fe23604699df551b3c06f9e2c405a3、W05 は c7d05b06a010617480428fba3ebca3123af81df7、字幕 0.4.0 は 5ac1b6db70fabf32420f2e805f1284854887efd0。W06記載時に未確認だったW05の役割・状態・合成シナリオを確認し、Phase 0 では接続画面だけ実装した。PR #3 は main に含まれていないため、ファイルとCIを持ち込まず固定版で独立回帰試験する。

React、Vite、Zod、esbuild は MIT、TypeScript と Firebase CLI は Apache-2.0。Firebase CLI は開発専用で、公開 JAR は CLI の検証を経て取得する。
