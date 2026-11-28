# Phase 5D-B 予算台帳の引き継ぎ

新規環境は既存の開発手順とNode 22／24、Java 21、ループバックのデモEmulatorで再現する。旧台帳がある場合は、移管手順を先に実行する。[開発手順](../development/mvp-p5b.md) · [移管と照合](../decisions/mvp-p5d-b-budget-ledger.md)

- Phase 5D-CではQ-01・Q-03の文脈処理やS-03の保持・復旧を作業範囲に応じて扱う。新規AI入口を追加した場合は、予約取得、用途に応じた認可と配送権取得、結果の精算を同じ契約に接続する。
- Phase 5E-Aでは1秒走査のイベント駆動化を扱う。配送試行・期限切れジョブの再試行方針と未確定債務を照合する。送信の可能性がある予約ではProviderを再実行せず、原予約IDを使う。削除と安全停止の道筋は予算から独立したまま維持する。
- Phase 5E-Bでは認可済みの会議・期限・資格の読み取りを共用し、`budgetSummary` と `aiBudgetPolicy` で算出した利用可否だけを参加者へ返す。管理者の金額・予約ID・証跡は運用者APIに限定する。対象JST月、稼働・表示状態、変更量に応じて論理操作を再計測する。
- 実環境の移行判断では、Firestoreの競合・ストレージとインデックス費用、月跨ぎ請求、Provider請求明細、Cloud Runと削除・通信費、W07のモデルや地域の契約条件を再確認する。証跡登録・精算の権限分離、再認証、保持期間と監査、独立復旧を受入条件とする。現段階のCLIはローカルFirestore Emulator専用。

[W07 引き継ぎ](https://github.com/kappa0303/kpn-burenai/blob/93e6ab3f2f5c4b44d242289aeb515efee0308d6e/docs/handover/W07-runtime-operations.md)
