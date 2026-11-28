# kpn-burenai

Google Meet向けAI会議支援システム。

## 現状
開発準備・技術検証段階。字幕取得方式、技術スタック、費用、安全性は検証後に確定する。

## 開発方針
GitHubで仕様・調査・判断・コード・テスト結果を管理する。参考資料は確定仕様と区別する。実際の会議データやAPIキーはコミットしない。

## MVP Phase 1

会議、認可、合成字幕受信のローカル開発手順は [Phase 1 開発ガイド](docs/development/mvp-p1.md) を参照してください。

## MVP Phase 0 の開発環境

Node.js 22.13 以上を使用します。ローカル開発、Emulator、テスト、安全境界は [開発ガイド](docs/development/mvp-p0.md) を参照してください。Windows開発者向けPowerShell手順は [Windows開発ガイド](docs/development/windows.md) にあります。字幕試作は [PR #3 の固定版](https://github.com/kappa0303/kpn-burenai/tree/5ac1b6db70fabf32420f2e805f1284854887efd0/prototypes/w01-p) で管理しています。
