# コミット識別情報の確認

所有者が指定した今後のコミット用メールアドレスは、対象リポジトリのローカル Git 設定に設定する。他の製品の設定や過去の履歴を変更しない。

```sh
git config --show-origin --get user.name
git config --show-origin --get user.email
git var GIT_AUTHOR_IDENT
git var GIT_COMMITTER_IDENT
```

これらの出力には識別情報が含まれるため、共有先に注意する。Git の author と committer は異なることがあり、環境変数 `GIT_AUTHOR_EMAIL` / `GIT_COMMITTER_EMAIL`、コマンド引数や自動化の設定による上書きにも注意する。

- ローカルの Git、VS Code、同じリポジトリで Git を使用する Codex アプリや GitHub CLI からのコミットは、各プロセスが実際に使用する Git の実効設定を確認する。サインイン情報とコミット識別情報は別物。各ツールが別の環境変数や作成方法を使う場合は、その設定も確認する。
- 別の clone や Codex Cloud など独立環境には、このマシンの設定が自動的に共有されるとは限らない。コミット前にその環境で同じ確認を行い、必要なら対象リポジトリだけに設定する。worktree は共通設定を共有する場合があり、worktree 固有設定の有効化状況も確認する。
- GitHub の Web 操作には別のメール設定があり、メール非公開設定が有効な場合は noreply となる。GitHub App や Bot の識別情報は自動的に人間のアドレスへ置き換えない。
- GitHub 上で本人に帰属させるには、そのアカウントに当該メールアドレスを追加・認証する。登録状態が不明なら GitHub の Settings → Emails で確認する。プライベートメールの公開をブロックする設定によって Push が拒否される場合は、その設定と公開方針を所有者が確認する。

参照：[GitHub のコミットメール設定](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)、[VS Code の Git 設定](https://code.visualstudio.com/docs/sourcecontrol/troubleshooting)。
