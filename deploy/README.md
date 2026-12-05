# Server deployment

`airoconcept.service` runs the Node 22 backend on `127.0.0.1:4800` behind Nginx. The backend serves the public site, admin panel and API. PostgreSQL runs in a dedicated Docker container bound to `127.0.0.1:5433`; its persistent volume is `airoconcept_pgdata`. `DATABASE_URL` and other production secrets live in `/etc/airoconcept/backend.env`.

`airoconcept-deploy.timer` checks the public GitHub `main` branch once per minute. On a change, the deploy service fetches the commit, installs locked dependencies, restarts the application, checks `/api/health`, and restores the prior commit if deployment fails. Inspect deployments with `journalctl -u airoconcept-deploy.service`.

The Telegram bot runs inside the backend process (`backend/src/bot-runner.js`). Its token and WebApp URL are entered in the admin panel (Sozlamalar) and stored in the `settings` table, so no extra env file or service is needed; the bot restarts automatically when the token changes. `airoconcept-bot.service` is only for running the bot as a separate process — if you use it, set `BOT_IN_BACKEND=0` in `/etc/airoconcept/backend.env`, otherwise both will poll with the same token (Telegram 409).

The live virtual host is `/etc/nginx/sites-available/sir.airoconcept.uz`; Certbot manages its HTTPS certificate and renewal. DNS for `sir.airoconcept.uz` points to the server before certificate issuance.

Employees use `https://my.airoconcept.uz/`, which redirects to the admin login. Its Nginx virtual host is in `my.airoconcept.uz.nginx` and uses the existing `airoconcept.uz` certificate covering the `my` subdomain.
