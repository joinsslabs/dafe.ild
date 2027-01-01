# Deploying Dafeild on a Node.js hosting plan

Written for a managed Node.js plan (such as Hostinger's). It has not been tried on one yet.

## App settings

| Setting | Value |
|---|---|
| Node version | 20 or newer |
| Install command | `npm install --omit=optional` (skips the 400MB local voice) |
| Start command | `npm start` |

## Environment variables

| Variable | Value |
|---|---|
| `HOST` | `0.0.0.0` |
| `PUBLIC_URL` | `https://your-subdomain.example.com` |
| `DAFEILD_ACCOUNTS` | `1` |
| `DAFEILD_DATA_DIR` | `~/dafeild-data` (your home folder, outside the app, so a redeploy does not erase accounts and videos) |
| `DAFEILD_LOCAL_VOICE` | `0` |
| `DAFEILD_MAX_RENDERS` | `1` |

Leave `PORT` to the host.

## First run

1. Open the site and create your account.
2. Add `DAFEILD_SIGNUP=closed` and restart, so no one else can sign up.

## Check before relying on it

1. Create a scene. An "FFmpeg is not available" error means the plan cannot run FFmpeg.
2. Redeploy, then confirm your account and scene are still there.
3. Watch for 503 errors, which mean the plan's memory or process limit was hit.

Back up `DAFEILD_DATA_DIR`. To move to a VPS later, copy that folder to the new server.
