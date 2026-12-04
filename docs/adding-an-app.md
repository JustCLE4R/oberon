# Adding a Managed App

Adding a new app takes under two minutes:

1. Check exact container names on the server:
   ```bash
   docker ps --format '{{.Names}}'
   ```
2. Add an entry to `config/apps.yaml`:
   ```yaml
   - id: my-app
     name: My App
     containers: [my-app-api, my-app-web]
     restartOrder: [my-app-api, my-app-web]
     defaultLogContainer: my-app-api
     atlasMonitors: [my-app]
   ```
3. Regenerate the `oberon-docker-proxy` allow-list so the proxy permits restarts for the new containers:
   ```bash
   pnpm run proxy:allowlist -- --write
   ```
4. Apply the updated proxy config (required for new container names) and reload Oberon:
   ```bash
   docker compose -f deploy/docker-compose.yml up -d oberon-docker-proxy
   ```
   Then run `/oberon reload` in Discord (or restart the `oberon` container).
