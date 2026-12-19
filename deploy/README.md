# Server deployment

`airoconcept.service` runs the Node 22 backend on `127.0.0.1:4800` behind Nginx. The backend serves the public site, admin panel and API. PostgreSQL runs in a dedicated Docker container bound to `127.0.0.1:5433`; its persistent volume is `airoconcept_pgdata`. `DATABASE_URL` and other production secrets live in `/etc/airoconcept/backend.env`.

`airoconcept-deploy.timer` checks the public GitHub `main` branch once per minute. On a change, the deploy service fetches the commit, installs locked dependencies, restarts the application, checks `/api/health`, and restores the prior commit if deployment fails. Inspect deployments with `journalctl -u airoconcept-deploy.service`.

The Telegram bot runs inside the backend process (`backend/src/bot-runner.js`). Its token and WebApp URL are entered in the admin panel (Sozlamalar) and stored in the `settings` table, so no extra env file or service is needed; the bot restarts automatically when the token changes. `airoconcept-bot.service` is only for running the bot as a separate process — if you use it, set `BOT_IN_BACKEND=0` in `/etc/airoconcept/backend.env`, otherwise both will poll with the same token (Telegram 409).

The live virtual host is `/etc/nginx/sites-available/sir.airoconcept.uz`; Certbot manages its HTTPS certificate and renewal. DNS for `sir.airoconcept.uz` points to the server before certificate issuance.

The root URLs serve the admin login directly. Employees use `https://my.airoconcept.uz/` and the owner and superadmins sign in at `https://sir.airoconcept.uz/`. Its Nginx virtual host is in `my.airoconcept.uz.nginx` and uses the existing `airoconcept.uz` certificate covering the `my` subdomain.

## Meta (Instagram, Facebook, Ads) and Telegram Ads

Meta credentials (Page ID, Instagram account ID, Page access token, App Secret, Ad Account ID, Ads token, Graph API version — default `v26.0`) are entered in the admin panel (Sozlamalar → Meta) and stored in the `settings` table; no env changes are needed.

In the Meta app, configure the webhook callback URL `https://sir.airoconcept.uz/api/webhooks/meta` (or the `my.` domain — both proxy to the same backend) with the verify token shown in Sozlamalar. Subscribe the `page` object to `messages` and `leadgen`, and the `instagram` object to `messages`. Every POST is verified with `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the App Secret); unsigned or mis-signed requests get 401.

All messages (incoming and outgoing, including auto-replies) are stored in the `conversations` and `messages` tables. Telegram client messages reach the same inbox through the bot (`POST /api/bot/message`); staff messages and the password dialog are never stored there.

Telegram Ads has no public advertiser API. Each Telegram campaign gets a bot deep link `https://t.me/<bot>?start=ad_<code>`; users who start the bot through it are attributed to the campaign (`clients.campaign_id` → `leads.campaign_id`). Spend and impressions are entered manually.

## Premium video montaj vositalari (rahbar boti → «🎥 Video yasash»)

The boss bot's video editor uses free, open-source tools. Install them once as root after deploying:

```bash
sudo bash /opt/airoconcept/deploy/install-video-tools.sh
```

It installs ffmpeg (with vidstab and libass), Montserrat fonts, a Python venv in `/var/lib/airoconcept/venv` (PySceneDetect, librosa, faster-whisper, DeepFilterNet, edge-tts, CPU-only PyTorch, about 2–3 GB) and HyperFrames + GSAP in `/var/lib/airoconcept/tools` (needs Node 22.19+). Everything lives under `/var/lib/airoconcept`, the only path the service can write. Any tool that is missing is skipped and the montage falls back to a simpler step; the admin panel (Sozlamalar → AI ulanishlari → «Premium video montaj vositalari») shows which tools are ready.

Optional environment variables: `VIDEO_WHISPER_MODEL` (default `small`; `medium` is more accurate for Uzbek but slower), `VIDEO_WHISPER_THREADS`, `VIDEO_LUT` (a `.cube` brand colour LUT; `/var/lib/airoconcept/brand.cube` is picked up automatically), `VIDEO_BRAND`.
