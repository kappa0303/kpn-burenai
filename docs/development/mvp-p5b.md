# Phase 5B のローカル再現

対象ブランチは `feature/mvp-p5b-integration`。Node.js 22.13 以上または 24、npm、Java 21、Python 3.12、Bash、curl、zip、unzip、Playwright Chromium を使用する。2つの `package-lock.json` を使用する。最新結果は [検証記録](../testing/mvp-p5b.md)、コード起点と残件は [引き継ぎ](../handover/mvp-p5b.md) を参照する。

```sh
git clone https://github.com/kappa0303/kpn-burenai.git
cd kpn-burenai
git switch feature/mvp-p5b-integration
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run build
npm test
npm run test:emulator:auth
npm run test:emulator
npm ci --ignore-scripts --prefix prototypes/w01-p
npm test --prefix prototypes/w01-p
prototypes/w01-p/scripts/package-extension.sh
```

ZIP は `prototypes/w01-p/dist/w01-p-extension-0.5.1.zip`。生成時にCRC、10ファイル、MV3、manifest版、権限、workerを検査する。Actions Artifact は14日保持。正本のGitコミットからいつでも再生成できる。ZIPのファイル時刻はチェックアウト時刻に従い、別チェックアウトのSHA-256は変わり得る。公開ストアへの登録は不要。ZIP 展開と Chrome への読み込みは [拡張ガイド](../../prototypes/w01-p/README.md) を使用する。

## 接続試験と実時間耐久

```sh
python -m venv /tmp/kpn-p5b-venv
. /tmp/kpn-p5b-venv/bin/activate
pip install playwright==1.58.0
python -m playwright install chromium
for participants in 3 4; do
  tests/ui/run-extension.sh memory --participants "$participants"
  tests/ui/run-extension.sh firestore --participants "$participants"
done
set -o pipefail
tests/ui/run-extension.sh firestore --participants 4 --endurance | tee endurance-4.log
```

Linux CI はブラウザ導入時に `--with-deps` を使う。実時間ジョブは中断時も保存できるよう標準出力に30分ごとのJSONを記録する。3人は `--participants 3`。手動で走らせる場合はブラウザ、API、Emulatorを起動するホストが2時間以上スリープしないよう設定する。終了時は議事録、合成ルームの削除と完了を照合する。Actionsの `Phase 5B real-time synthetic endurance` は独立した実行定義。手動ディスパッチの可用性はこのworkflowがデフォルトブランチにあるかにも依存するため、未マージ中は上のブランチ取得からのローカル手順を利用できる。ジョブ定義を追加した時点では実時間120分は未実施。

利用者が一人で手動確認する場合は、別々のシェルで `npm run emulators`、起動後 `npm run emulator:seed:core`、`KPN_P5A_SYNTHETIC_EXTENSION=1 npm run dev:api`、`npm run dev:web`。Web は `http://127.0.0.1:5173`。主催者と運用者のメールは `host@example.invalid`、`operator@example.invalid`。パスワードは [合成seed](../../scripts/seed-p1.ts) の `syntheticPassword`。参加者は別ブラウザプロファイルの参加コードを使い、全員承認・本人同意・担当者説明を経て開始する。合成接続の文書だけを開いた状態で、公開鍵、ペアコード、会議ID・世代・同意版を照合し、合成字幕を開始する。

## 設定と調査

| 変数・構成 | 用途と値 |
| --- | --- |
| `KPN_P5A_SYNTHETIC_EXTENSION` | 任意。`1` でループバックの拡張接続を有効化 |
| `KPN_CHROMIUM` | 任意。ローカルで利用するブラウザの実行ファイル。CI は Playwright Chromium |
| `KPN_UI_STORE`, `KPN_UI_PASSWORD`, `KPN_UI_TELEMETRY`, `KPN_UI_API_PID`, `KPN_UI_SCREENSHOTS` | テスト専用。ランナーがストア、合成パスワード、計測ファイルとPIDを設定。スクリーンショットは任意 |
| `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST` | 任意。設定時は各 `127.0.0.1:8180`、`127.0.0.1:9099` |
| `GCLOUD_PROJECT`, `GOOGLE_CLOUD_PROJECT`, `GCP_PROJECT`, `CLOUDSDK_CORE_PROJECT`, `FIREBASE_PROJECT`, `FIREBASE_PROJECT_ID`, `VITE_FIREBASE_PROJECT_ID` | 任意。設定時は全て `demo-kpn-foundation` |
| 実プロバイダー、ADC、APIキー、設定 | ローカルガードにより拒否。合成開発用シェルで実資格を外し、固定設定と [禁止変数](../../apps/api/src/local-config.ts) を確認する |
| `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` | 任意。配布物取得経路と検証用証明書。Emulatorはローカル接続 |

ポーリング比較は、`node --import tsx tests/ui/server.ts` と `npm run dev:web` を別々に起動し、`python tests/ui/polling.py` を実行する。ベースラインは別のクリーンな `38f946e` チェックアウトで起動し、Phase 5Bの同じスクリプトをループバックWebにつなぐ。各版の起動は順番に行う。[ポーリングの測定条件](../testing/mvp-p5b-cost.md)

接続不可ならヘルスの `mode=local`、`ai=mock`、`extension=synthetic-p5a`、4つのポート、Auth seed、古いWebプロセスを確認する。拡張が読み込めない端末では `chrome://policy` の管理状況と Chrome 137 以上を確認し、Actions の Playwright Chromium の検証結果と区別する。Firestore JAR の取得が拒否されるときは公式配布を利用できる環境で再実行する。失敗報告には合成版、ストア、段階、エラーコード、件数、時刻を残す。本文、同意者、鍵、資格、招待値は添付しない。期限試験と削除後照合を済ませて停止する。
