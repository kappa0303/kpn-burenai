# kpn-burenai

Google Meet向けAI会議支援システム。

## 現状
開発・技術検証段階です。実会議への適用や本番運用の安全性を保証するものではありません。仕様、実装、試験結果と未検証事項は区別します。基本要求は [要求仕様](docs/requirements/initial-spec.md) を参照してください。

## 開発方針
GitHubで仕様・調査・判断・コード・テスト結果を管理する。参考資料は確定仕様と区別する。実際の会議データやAPIキーはコミットしない。

合成データを使用し、[データ取扱方針](docs/development/data-handling.md)、[セキュリティ方針](SECURITY.md)、[公開前確認](docs/testing/p03-publication-review.md) を参照してください。設定例の [.env.example](.env.example) は説明用であり、自動読み込みを前提としません。

## ライセンス

所有者の方針として、現段階では独自コードにオープンソースライセンスを設定していません。公開されていることだけを理由に、独自コードの再利用・再配布の許諾を推定しないでください。GitHub 上の閲覧・フォーク等には同サービスの利用条件が適用されます。第三者の依存物には各々のライセンスが適用されます。詳細は [第三者ライセンス確認](THIRD_PARTY_NOTICES.md) を参照してください。

## MVP Phase 1

会議、認可、合成字幕受信のローカル開発手順は [Phase 1 開発ガイド](docs/development/mvp-p1.md) を参照してください。

## MVP Phase 0 の開発環境

Node.js 22.13 以上を使用します。ローカル開発、Emulator、テスト、安全境界は [開発ガイド](docs/development/mvp-p0.md) を参照してください。Windows開発者向けPowerShell手順は [Windows開発ガイド](docs/development/windows.md) にあります。字幕試作は [PR #3 の固定版](https://github.com/kappa0303/kpn-burenai/tree/5ac1b6db70fabf32420f2e805f1284854887efd0/prototypes/w01-p) で管理しています。
