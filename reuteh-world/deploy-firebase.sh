#!/usr/bin/env bash
# Puts REUTEH WORLD online in a Firebase project. Made for Google Cloud Shell: ./deploy-firebase.sh <firebase-project-id>
# The game server runs on Cloud Run, because Firebase Hosting cannot carry live multiplayer connections (WebSockets).
# Firebase Hosting gives it the short https://<project>.web.app address. Safe to run again to update the game.
set -euo pipefail
P=${1:?Usage: ./deploy-firebase.sh your-firebase-project-id}; R=europe-west1; NAME=reuteh-world
cd "$(dirname "$0")"

echo "1/4  Switching on the Google services the game needs"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project "$P"
SA="$(gcloud projects describe "$P" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"
gcloud projects add-iam-policy-binding "$P" --member "serviceAccount:$SA" --role roles/run.builder --condition=None --quiet >/dev/null

echo "2/4  Storing the database link as a secret"
if ! gcloud secrets describe reuteh-db --project "$P" >/dev/null 2>&1; then
  read -rsp "     Paste the Neon connection string (it stays hidden), then press Enter: " URL; echo
  [[ $URL == postgres*://* ]] || { echo "     That should start with postgresql://"; exit 1; }
  printf %s "$URL" | gcloud secrets create reuteh-db --data-file=- --replication-policy=automatic --project "$P"
fi
gcloud secrets add-iam-policy-binding reuteh-db --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor --project "$P" --quiet >/dev/null

echo "3/4  Building and starting the game (a few minutes)"
# One instance only: each world lives in the memory of a single server.
gcloud run deploy "$NAME" --source . --project "$P" --region "$R" --allow-unauthenticated --quiet \
  --min-instances 0 --max-instances 1 --concurrency 200 --cpu 1 --memory 512Mi --timeout 3600 \
  --set-env-vars TRUST_PROXY=1,SECURE_COOKIES=1 --set-secrets DATABASE_URL=reuteh-db:latest
GAME=$(gcloud run services describe "$NAME" --project "$P" --region "$R" --format='value(status.url)')
echo; echo "     The game is online: $GAME"; echo

echo "4/4  Giving it a short Firebase address"
D=$(mktemp -d); mkdir "$D/public"
printf '{"hosting":{"public":"public","redirects":[{"source":"**","destination":"%s","type":302}]}}' "$GAME" > "$D/firebase.json"
if (cd "$D" && npx -y firebase-tools@latest deploy --only hosting --project "$P" --non-interactive); then echo "     Short address: https://$P.web.app"
else echo "     The short address did not work this time. The game still works at $GAME"; fi
