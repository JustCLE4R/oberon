# Architecture

## High-Level Components

Oberon is a single-package TypeScript/Node 24 service organized into pure domain logic and thin I/O adapters:

- `src/config/` — Zod schemas for environment variables (`env.ts`) and managed applications (`apps.yaml` via `apps.ts`). Validation failures exit with code `1` naming the offending field without ever printing secret values.
- `src/core/` — Pure, side-effect-free logic:
  - `permissions.ts`: guild/channel/DM/level/lockdown/read-only enforcement
  - `redact.ts`: multi-pattern secret redaction for logs, errors, and heartbeat messages
  - `logfilter.ts`: plain-text and error-level log filtering + Discord inline/attachment formatting
  - `cooldown.ts` & `ratelimit.ts`: per-app cooldowns, global hourly cap, single-flight lock, per-user rate limits
  - `restart-plan.ts`: container restart sequence and live progress formatting
  - `autocomplete-order.ts`: health-first (`down` -> `degraded` -> `up`) sorting
  - `proxy-allowlist.ts`: regex generator for `wollomatic/socket-proxy`
- `src/storage/` — `better-sqlite3` (WAL mode) storing 400-day audit logs, persistent lockdown state, cooldown timestamps, restart history, and single-use confirmation tokens.
- `src/docker/` — Plain `fetch` HTTP client targeting `oberon-docker-proxy:2375` plus multiplexed log-stream frame decoder (`log-stream.ts`).
- `src/atlas/` — Typed HTTP client for Atlas status/incidents/history/health and heartbeat pusher.
- `src/host/` — Read-only `/proc`, `statfs`, and `/sys/class/thermal` readers.
- `src/signals/` — 1-minute host signal evaluator pushing `host-disk` and `host-containers` heartbeats to Atlas.
- `src/report/` — Daily summary report builder and timezone-aware scheduler.
- `src/integrations/` — Optional Phase 3 clients (Jellyfin, *arr suite, Minecraft status/SLP, Cloudflare Tunnel).
- `src/discord/` & `src/commands/` — `discord.js` v14 (`Guilds` intent only) interaction router, confirmation/pagination handlers, and command implementations.
- `src/health/` — HTTP `/health` endpoint monitored by Atlas and Docker `HEALTHCHECK`.

## Network Topology

- `oberon_internal` (`internal: true`): Connects `oberon` and `oberon-docker-proxy` only.
- `atlas_net` (external): Connects `oberon` and `atlas` for `/api/v1/*`, heartbeats, and `/health`.
- `media-net` (external, optional): Enabled only when Jellyfin or *arr integrations are active.
