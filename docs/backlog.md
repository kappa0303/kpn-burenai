# 開発継続性バックログ

## 現状確認（2026-11-28）

GitHub の `main`（`b81b67b`）、字幕試作、統合設計、MVP Phase 4（`f576f06`）と既存PRを確認した。今回の確認はGitHub上の記録のレビューに基づく。クラウド作業領域やAIの会話にだけ残る成果物の有無、別のローカル端末での再現、本番の構成と稼働は未確認。

| 方針 | 確認結果 |
| --- | --- |
| GitHubを正本とし、開発資産と作業の区切りを保存する | 基本要求仕様はmainにある。調査、字幕試作、MVP Phase 0〜4はGitHubのブランチとPRで確認した。Phase 4にはソース、設計判断、検証記録、後続課題を含む引き継ぎ資料がある。[PR #1〜#12](https://github.com/kappa0303/kpn-burenai/pulls?q=is%3Apr)、[Phase 4 PR](https://github.com/kappa0303/kpn-burenai/pull/12) |
| ローカルで再開し、他のAIや人間に引き継ぐ | 字幕試作はソースからZIPを再生成できる。MVPはNode.js、npm、Java、Firebase Emulator、Mock AIによる手順がある。Phase 4の記録ではFirestore Emulatorの公式JAR取得が阻まれ、その統合試験は未実施。[字幕試作](https://github.com/kappa0303/kpn-burenai/pull/3)、[Phase 4 開発ガイド](https://github.com/kappa0303/kpn-burenai/blob/f576f0641e26aa616bd286ff9659ae90a284bec3/docs/development/mvp-p4-integration.md) |
| 環境変数・外部サービス・認証の設定を文書化する | ローカルのデモ環境と合成アカウントの手順があり、一部の変数は開発ガイドやコードに記載されている。確認した文書には対象環境ごとの一覧がなく、本番サービスは設計候補の段階。[Phase 0 開発ガイド](https://github.com/kappa0303/kpn-burenai/blob/f576f0641e26aa616bd286ff9659ae90a284bec3/docs/development/mvp-p0.md)、[W06 技術判断](https://github.com/kappa0303/kpn-burenai/pull/6) |
| 本番の稼働・保守をAI開発ツールの契約から独立させる | W06に本番構成の候補がある。確定構成、運用担当者のアクセス、デプロイ・復旧の手順と実証は今回確認できていない。[W06 統合設計PR](https://github.com/kappa0303/kpn-burenai/pull/6) |

## 未対応

- [ ] **GitHubへの保存確認**。作業中のクラウド環境やAIの会話にある引き継ぎ情報を、対象作業のGitHubブランチやPRと照合する。保存漏れがあれば、機密情報を含まない形で関連文書へ反映する。
- [ ] **別のローカル環境での再現**。GitHubの固定コミットから、人間または別のAIツールが字幕試作の再生成とMVPの起動・ビルド・テストを手順書だけで再現する。Firestore Emulatorを含む結果と不足手順を `docs/testing/` と開発ガイドに記録する。
- [ ] **設定と認証の一覧化**。MVPのコード・起動スクリプト・CIを照合し、環境変数の用途・必須性・対象環境・設定例、外部サービスの構成、認証の取得・設定方法を開発ガイドに集約する。本番構成確定時には必要権限、秘密情報の保管先・設定・更新方法を追記する。
- [ ] **本番の運用引き継ぎ**。本番導入前に、運用担当者が管理するサービス・権限で、AI開発ツールなしにデプロイ、監視、ロールバック、復旧を行う手順をリポジトリに記録し、結果を検証記録へ残す。
