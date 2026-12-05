# Server deployment

`airoconcept.service` runs the Node 22 backend on `127.0.0.1:4800` behind Nginx. The backend serves the public site, admin panel and API. SQLite data lives outside the Git checkout at `/var/lib/airoconcept/airoconcept.db`; production secrets live in `/etc/airoconcept/backend.env`.

`airoconcept-deploy.timer` checks the public GitHub `main` branch once per minute. On a change, the deploy service fetches the commit, installs locked dependencies, restarts the application, checks `/api/health`, and restores the prior commit if deployment fails. Inspect deployments with `journalctl -u airoconcept-deploy.service`.

The Telegram bot needs a BotFather token and is not started by the web service.

The live virtual host is `/etc/nginx/sites-available/sir.airoconcept.uz`; Certbot manages its HTTPS certificate and renewal. DNS for `sir.airoconcept.uz` points to the server before certificate issuance.
