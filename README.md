# Dafeild — AI Video Director Studio

Write a scene or a whole script, choose camera moves, lens, color and characters, and get MP4 clips you can retake, arrange and stitch into a movie. The same tools are available to AI assistants through a built-in MCP server.

## Quick start

Needs Node.js 20 or newer. FFmpeg is installed with the packages.

```bash
npm install
npm start
```

Open **http://localhost:3456**. On Windows you can double-click `start-studio.bat` instead.

## Where the video comes from

For each shot the studio tries, in this order:

1. **The provider for your chosen model**, if you added its key: Google Gemini, OpenAI Sora or Runway.
2. **Your ComfyUI server**, then **Fal.ai**, **Replicate** and **HuggingFace Inference**, if configured.
3. **Free HuggingFace ZeroGPU Spaces** (LTX-Video, plus Wan 2.1 when you supply a start frame). They work without a key until the small anonymous quota runs out. A free [HuggingFace token](https://huggingface.co/settings/tokens) gives you more.
4. **A local animatic preview**: a moving, layered storyboard drawn on your computer. It is not AI video. It is always tagged `PREVIEW — NOT AI`, costs nothing, and says why no provider was used. If you uploaded a start or end frame, those images are shown instead.

AI models return short shots (usually 3 to 12 seconds) whatever duration you ask for, and the studio shows the real length. Only previews go up to 5 minutes.

Add keys in the app under **Cloud GPU & Keys** (kept in your browser), or as environment variables:

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY`, `OPENAI_API_KEY`, `RUNWAY_API_KEY`, `FAL_KEY`, `REPLICATE_API_TOKEN`, `HF_TOKEN` | Provider keys |
| `COMFYUI_URL` | Your ComfyUI server, for example `http://127.0.0.1:8188` |
| `PORT`, `HOST` | Default `3456` and `127.0.0.1` |
| `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_STUDIO`, `PUBLIC_URL` | Stripe Checkout |
| `FFMPEG_PATH` | Use your own FFmpeg |
| `DAFEILD_DATA_DIR`, `DAFEILD_RENDERS_DIR` | Where the library and videos are stored |
| `DAFEILD_OFFLINE=1` | Never contact the free cloud services |

**There is no login.** The server only accepts connections from your own computer. If you set `HOST` to share it, put it behind something that handles authentication.

## The two screens

`/` is the gallery: create a scene or a short script, remix, retake, and build a movie.
`/studio.html` is the advanced studio with the model catalog, ComfyUI export, MCP hub and plans.

## Spoken dialogue

Type a line and it is spoken in the clip, over the existing sound. It uses OpenAI speech if you have a key,
otherwise the free Kokoro voice model on your computer (installed by `npm install`, about 400MB, plus a
90MB model downloaded the first time). Mouth movements are not synced.

Hosting it on a Node.js plan: see [DEPLOY.md](DEPLOY.md).

## Accounts

Accounts turn on by themselves when `HOST` lets other machines connect, or with `DAFEILD_ACCOUNTS=1`.
`DAFEILD_ACCOUNTS=0` turns them off; do that only on a network you trust.

- Each user has a private library and renders under `data/users/`. Your single-user library is not moved into any account.
- Free accounts never use the server's paid provider keys. They bring their own or use the free options. Pro and Studio accounts use the server's keys, with no credit or usage limit.
- `DAFEILD_SIGNUP=closed` stops new sign-ups. Create your own account first.
- MCP agents sign in with a token from the account menu (`Authorization: Bearer ...`).
- Adding external MCP servers and per-user ComfyUI addresses is disabled.
- For billing, point a Stripe webhook at `/api/billing/webhook` (events `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`) and set `STRIPE_WEBHOOK_SECRET`. Without it, cancellations don't downgrade anyone.
- Put HTTPS in front of it and set `PUBLIC_URL` to the `https://` address.
- Not included: password reset and email verification, which need an email service.

## Features

- **Script to movie**: splits a script into up to 8 scenes, renders each and stitches them.
- **Timeline**: reorder, trim, and choose cut, dissolve, whip, flash, wipe or circle transitions.
- **Retake**: re-renders only the seconds you choose and splices them in. The previous take is kept in `public/renders`.
- **Exports**: MP4 at 720p or 1080p, 9:16 vertical crop, 15-second trailer.
- **ComfyUI export**: a Wan 2.1 workflow that uses only built-in nodes. Get the model files from the [ComfyUI Wan examples](https://comfyanonymous.github.io/ComfyUI_examples/wan/).

## MCP server

Over stdio, for Claude Desktop, Cursor and others:

```json
{ "mcpServers": { "dafeild-video-studio": { "command": "node", "args": ["/path/to/dafe.ild/mcp-server.js"] } } }
```

Or over HTTP while the studio is running: `POST http://localhost:3456/api/mcp/rpc`.

## Tests

```bash
npm test
```

Tests run offline in a temporary folder and never touch your library.
