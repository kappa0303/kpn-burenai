# Windows ローカル開発・Meet確認ガイド

Node.js 22.13 以上、PowerShell 7 推奨、Chrome が必要です。Java 21 は Emulator 用です。初回は公開 npm への接続が必要で、Firestore Emulator は公式配布JARを取得します。

## 1. 準備

Git for Windows を公式サイト https://git-scm.com/install/windows から導入し、PowerShellを開き直します。Node.js 22.13以上と、Emulator用に Java 21 を導入します。初回は作業用フォルダーで次を実行します。

    git --version
    git clone https://github.com/kappa0303/kpn-burenai.git
    cd kpn-burenai

GitHubの認証を求められた場合は、利用中の正式なGit認証手順に従ってください。既にclone済みの場合はリポジトリのルートへ移動します。既存変更を確認して作業ブランチを更新します。

    git status --short
    git switch feature/mvp-p5d-e-dev-workflow
    git pull

Node.jsは公式サイト、JavaはEclipse Temurin 21から導入します。既存のローカル変更がある場合は保存してから続けてください。

## 2. 環境確認・セットアップ

    .\scripts\windows\dev.ps1 check
    .\scripts\windows\dev.ps1 setup

実資格情報や.envは不要です。GOOGLE_APPLICATION_CREDENTIALS、FIREBASE_CONFIG、GCLOUD_PROJECTなど実プロジェクトの設定を開発セッションに持ち込まないでください。設定有無だけ警告し、値は表示しません。実会議字幕、APIキー、個人情報をリポジトリやログへ保存しないでください。

スクリプト実行がブロックされた場合、このPowerShellプロセスに限り実行を許可します。

    Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

## 3. 開発サーバー

    .\scripts\windows\dev.ps1 start
    .\scripts\windows\dev.ps1 health

ブラウザーで http://127.0.0.1:5173 を開きます。APIは127.0.0.1:8787に固定。起動PIDとログはGit管理外の .kpn-dev\ に置きます。

    .\scripts\windows\dev.ps1 stop

起動に失敗したら .kpn-dev\api.err.log / web.err.log を確認します。起動は準備確認に最大60秒待ちます。ポートが使用中でも別プロセスは自動停止しません。所有者を確認してから閉じてください。

## 4. テストとEmulator

    .\scripts\windows\dev.ps1 test
    .\scripts\windows\dev.ps1 emulator-test

前者はlint、型検査、単体テスト、ビルド、Auth Emulatorを実行します。後者はAuth/Firestore Emulatorを起動して統合試験します。初回ダウンロードにはネットワークとJava 21が必要です。

常駐Emulatorを個別に起動する場合:

    .\scripts\windows\dev.ps1 emulators-start
    .\scripts\windows\dev.ps1 seed
    .\scripts\windows\dev.ps1 emulators-stop

resetはローカル合成Auth/Firestoreデータを消去します。

    .\scripts\windows\dev.ps1 reset

資格設定の拒否やEmulator取得失敗は隠さず記録し、実クラウドへ切り替えて続行しないでください。

## 5. Chrome拡張とMeet

    .\scripts\windows\dev.ps1 extension

Chromeのchrome://extensionsと展開フォルダーが開きます。デベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」から prototypes\w01-p\extension を選択します。Meetテスト会議タブを再読み込みし、標準字幕をオンにします。拡張アイコンから状態を確認し、参加者全員へ目的を説明し同意を得てから取得します。終了時は停止します。

ソース更新時はchrome://extensionsの更新ボタンを押し、Meetタブも再読み込みします。拡張の更新後に停止状態やエラーが出たら状態確認後に再開します。

拡張は字幕取得を調べる試作です。実システムの本番拡張として扱わず、実字幕を外部へ送信・保存しないでください。実機Meet、参加者間表示、会議品質はこの自動検証では確認されません。

## 6. 困ったとき

| 症状 | 対処 |
| --- | --- |
| nodeがない / 22.13未満 | Node.js導入後にPowerShellを開き直してcheck |
| npm ci失敗 | 公開npm接続を確認 |
| Javaなし | Emulatorを使う場合だけTemurin 21を導入 |
| Emulator JARの取得失敗 | 公開Firebase配布先への接続を確認。失敗時は未検証 |
| 9099/8180/5173/8787使用中 | 所有者を確認し、無関係なプロセスをkillしない |
| 字幕領域が見つからない | Meet字幕をオンにしてタブを再読み込み。診断を公開しない |
| 拡張更新/ページ変更エラー | 拡張を更新し、Meetタブを再読み込みして確認 |

Windows実行結果は [CI・検証計画](../testing/mvp-p5d-e-ci.md) に追記します。未実施の試験を成功扱いしないでください。
