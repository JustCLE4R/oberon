<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.svg" />
  <img alt="Oberon banner" src="assets/hero-dark.svg" />
</picture>

# Oberon

[![CI](https://github.com/yudistira/oberon/actions/workflows/ci.yml/badge.svg)](https://github.com/yudistira/oberon/actions/workflows/ci.yml)
![Node 24](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/part%20of-yudistira.dev-7dd3fc)

**Discord control room for the `yudistira.dev` home server.**

Oberon lets the server owner and trusted operators inspect status, read redacted container logs, inspect host resources, and restart broken services directly from Discord — including from a phone — without exposing SSH, a web dashboard, or the raw Docker socket.

- **Atlas sends all alerts.** Oberon never duplicates alert webhooks and requires zero code changes in Atlas.
- **Safe by construction.** Docker access goes through a method+path regex allow-list proxy (`wollomatic/socket-proxy`) with managed container names baked into the proxy configuration itself.

---

## Restart Flow Walkthrough

```text
Operator: /app restart rhea reason:"API hung after deploy"
Oberon (ephemeral): ⚠️ Restart Rhea?
                    Containers: tools-backend → tools-gateway
                    Atlas now: 🔴 API down · 🟢 Website up
                    [ Restart ]  [ Cancel ]   (Expires in 60s)
Operator clicks [Restart]:
Oberon (in #ops):   🔄 Restarting Rhea… requested by @dimas
                    ✅ tools-backend restarted · healthy after 12s
                    ✅ tools-gateway restarted · healthy after 4s
                    ⏳ Waiting for Atlas…
                    ✅ Atlas: API up · Website up (after 48s)
                    ✅ Done in 1m 04s.
```

---

## Architecture

```mermaid
flowchart LR
  Discord["Discord (#ops / #ops-log)"] <-->|discord.js Gateway| Oberon
  Atlas["Atlas (status & alerts)"] <-->|"GET /api/v1/* & heartbeat"| Oberon
  Atlas -->|GET /health| Oberon
  Oberon -->|"HTTP allow-list (:2375)"| Proxy["oberon-docker-proxy (wollomatic/socket-proxy)"]
  Proxy -->|"ro socket"| Sock["/var/run/docker.sock"]
  Host["Host /proc, /mnt/data, /sys/class/thermal"] -->|read-only mounts| Oberon
```

See [docs/architecture.md](docs/architecture.md) and [docs/threat-model.md](docs/threat-model.md) for trust boundaries and design details.

---

## Commands Summary

| Group | Commands | Access |
| --- | --- | --- |
| `/atlas` | `status`, `monitor`, `uptime`, `incidents` | Viewer |
| `/app` | `list` (V), `info`, `logs`, `stats`, `restart`, `events` (O), `stop`, `start` (W) | Viewer / Operator / Owner |
| `/host` | `overview`, `disk`, `top`, `docker` (O), `prune` (W) | Operator / Owner |
| `/oberon` | `help`, `ping`, `about` (V), `audit` (O), `permissions`, `lockdown`, `unlock`, `reload` (W) | Viewer / Operator / Owner |
| `/report` | `now` (`24h` / `7d`) | Operator |
| Integrations *(optional)* | `/media *`, `/arr *`, `/mc status`, `/tunnel status` | Viewer / Operator |

Full reference: [docs/commands.md](docs/commands.md).

---

## Safety Design Highlights

1. **No raw Docker socket mount in Oberon.** `oberon-docker-proxy` (`wollomatic/socket-proxy`) filters by HTTP method and exact path regex on an `internal: true` network. `containers/create`, `exec`, `archive`, `kill`, `DELETE`, `update`, and unlisted container mutations are blocked with `403`.
2. **Three-tier authorization.** Viewer (roles), Operator (roles), Owner (user IDs in env only). Checked on guilds, channels (no DMs), slash invocation, and **re-checked on every button click**.
3. **Action limits & kill switch.** Per-app cooldowns, global hourly restart cap, single-flight lock per app, confirmation prompts with single-use expiring tokens, `READ_ONLY=true`, and persistent `/oberon lockdown`.
4. **Secret redaction.** Tokens, JWTs, credentials in URLs, `KEY=value` secrets, high-entropy config strings, and Oberon's own env secrets are stripped before reaching Discord.
5. **400-day SQLite audit log** + optional `#ops-log` stream.

---

## Quick Setup

1. Copy `.env.example` to `.env` and fill in Discord credentials, allowed guild/channel/role/owner IDs, and optional tokens.
2. Verify container names in `config/apps.yaml`, then sync the proxy allow-list:
   ```bash
   pnpm install
   pnpm run proxy:allowlist -- --write
   pnpm run deploy-commands
   ```
3. Run checks and start:
   ```bash
   pnpm run check
   docker compose -f deploy/docker-compose.yml up -d --build
   ```

Detailed guide: [docs/deployment.md](docs/deployment.md) · Adding apps: [docs/adding-an-app.md](docs/adding-an-app.md).

---

## Ecosystem

- **Atlas** — Uptime monitoring, public status page, and alert webhooks (`status.yudistira.dev`)
- **Rhea** — Multi-container utility platform
- **Charon** — Discord voice standby bot

Oberon · part of yudistira.dev
