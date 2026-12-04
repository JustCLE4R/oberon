# Threat Model

Oberon is designed to be **safe by construction**: even if a Discord account or Oberon's own runtime is compromised, damage is strictly bounded.

## Assets

1. Host OS and root filesystem (`/`, `/mnt/data`, `/var/run/docker.sock`)
2. Running containers and data volumes (MySQL, `minecraft`, `cloudflared`, Atlas, Rhea, Charon)
3. Secrets in `.env` and container logs (Discord tokens, API keys, database URLs)
4. Service availability (preventing mass restarts or stopping Atlas)

## Trust Boundaries

1. **Discord -> Oberon**: Untrusted user input over Discord Gateway. Filtered by guild allow-list, channel allow-list, no DMs, per-user rate limit, three-tier permission check, and button re-checks.
2. **Oberon -> `oberon-docker-proxy`**: Separated on an `internal: true` bridge network. The proxy is the **security enforcement point** for Docker operations.
3. **Container Logs/Errors -> Discord**: Untrusted text may contain secrets. All output passes through `Redactor` before leaving Oberon.

## Mitigations

| Threat | Mitigation |
| --- | --- |
| **Stolen Operator account** | Limited to read commands + restarting listed apps, subject to per-app cooldown (120s) and global hourly cap (10/hr). Every attempt is audited; Owner can trigger `/oberon lockdown`. |
| **Stolen Owner account** | Can additionally stop/start listed apps (except `protect: [stop]` such as Atlas) and prune unused images/build cache. Still cannot `exec`, create containers, mount files, or run host commands. |
| **Leaked `DISCORD_TOKEN`** | Attacker can reply as the bot on Discord, but cannot call internal Docker proxy or access host files. Rotate token in Discord Developer Portal. |
| **Bug or RCE inside Oberon container** | Oberon runs non-root (`node`), `read_only: true`, `no-new-privileges: true`, `mem_limit: 256m`, no published ports, and talks to `wollomatic/socket-proxy` which rejects `POST /containers/create`, `exec`, `archive`, `kill`, `DELETE`, `update`, and unlisted container names with HTTP `403`. |
| **Secrets in container logs** | `/app logs` is ephemeral by default (`public: false`) and runs `Redactor` (env secrets, Discord/Telegram tokens, Bearer/Basic, JWT, URL creds, `KEY=value` secrets, high-entropy config tokens). |
| **Mis-click / mass restart** | Confirmation prompts with 60s expiry and single-use SQLite tokens, single-flight lock per app, and ordered restart stopping at the first failure. |
| **Discord outage** | Host services and Atlas alert webhooks remain unaffected. |

## Accepted Risks

- An Owner or compromised Oberon container can stop/restart managed non-protected containers, causing temporary downtime for those specific apps.
- If `oberon-docker-proxy` is configured with `apps.yaml` out of sync, newly added apps cannot be restarted until `deploy/docker-compose.yml` is updated via `pnpm run proxy:allowlist -- --write`. CI enforces sync on every commit.
