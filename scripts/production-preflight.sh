#!/usr/bin/env bash
# Read-only Cloud Shell preflight. No keys, secret values, or account details.
set -euo pipefail
project='kpn-burenai'
region='asia-northeast1'
printf '%s\n' '対象プロジェクト: kpn-burenai' '有効な対象API:'
gcloud services list --enabled --project="$project" \
  --filter='config.name:(firestore.googleapis.com OR run.googleapis.com OR cloudscheduler.googleapis.com OR generativelanguage.googleapis.com OR firebasehosting.googleapis.com OR identitytoolkit.googleapis.com)' \
  --format='value(config.name)'
printf '%s\n' 'Firestore データベース:'
gcloud firestore databases list --project="$project" --format='value(name)'
printf '%s\n' 'Firestore TTL ポリシー:'
gcloud firestore fields ttls list --project="$project"
printf '%s\n' 'Cloud Run サービス:'
gcloud run services list --project="$project" --region="$region" --format='value(metadata.name)'
printf '%s\n' 'Cloud Scheduler ジョブ:'
gcloud scheduler jobs list --project="$project" --location="$region" --format='value(name,state)'
printf '%s\n' '読取確認のみ終了しました。設定・デプロイは行っていません。'
