# Oberon: Design

**Discord control room for the yudistira.dev home server.**

Status: draft for review · Date: 2026-12-04 · Part of yudistira.dev, alongside Rhea, Charon and Atlas.

---

## Contents

1. [What Oberon is](#1-what-oberon-is)
2. [How it fits with the other projects](#2-how-it-fits-with-the-other-projects)
3. [Goals, non-goals, anti-goals](#3-goals-non-goals-anti-goals)
4. [Who can do what](#4-who-can-do-what)
5. [All commands](#5-all-commands)
6. [How the main flows work](#6-how-the-main-flows-work)
7. [Host signals sent to Atlas](#7-host-signals-sent-to-atlas)
8. [Daily report](#8-daily-report)
9. [Integrations](#9-integrations)
10. [Safety design](#10-safety-design)
11. [Architecture](#11-architecture)
12. [Configuration](#12-configuration)
13. [Deployment](#13-deployment)
14. [Testing](#14-testing)
15. [Docs and portfolio](#15-docs-and-portfolio)
16. [Release phases](#16-release-phases)
17. [Open questions](#17-open-questions)
18. [Approaches considered](#18-approaches-considered)

---

## 1. What Oberon is

Oberon is a Discord bot that lets the owner look into and act on the home server from Discord, including from a phone. Typical uses:

- Atlas posts "🔴 Rhea · API is down". The owner types `/app logs rhea`, sees the error, then `/app restart rhea`. Oberon confirms, restarts the containers, and reports back once Atlas sees Rhea up again.
- "Is the disk filling up?" → `/host disk`.
- "What's using all the memory?" → `/host top`.

**Name:** Oberon is the king of Uranus's moons, a fitting name for the bot that oversees the others.

**The boundary:**
- **Atlas sends all alerts.** Oberon never posts alerts. Atlas's webhook alerts stay exactly as they are, and Atlas needs **no code changes**. Oberon only reads Atlas's public API.
- **Oberon runs commands.** It replies to slash commands and does only a fixed set of actions on a listed set of apps. It never runs arbitrary shell commands.

---

## 2. How it fits with the other projects

```
                       ┌──────────────── Discord ────────────────┐
                       │  #alerts  ← Atlas webhook (unchanged)    │
                       │  #ops     ↔ Oberon slash commands        │
                       │  #ops-log ← Oberon activity log          │
                       └───────────────▲─────────────────────────┘
                                       │ discord.js gateway
┌──────────── home server (Docker) ────┼──────────────────────────────────────┐
│                                      │                                       │
│   ┌──────────┐  GET /api/v1/*   ┌────┴─────┐  HTTP (allow-list)  ┌────────────────────┐
│   │  Atlas   │◄─────────────────┤  Oberon  ├────────────────────►│ oberon-docker-proxy│
│   │          │  heartbeat push  │          │                     │ (method+path allow │
│   │          │◄─────────────────┤          │                     │  list, socket :ro) │
│   └────┬─────┘                  └────┬─────┘                     └─────────┬──────────┘
│        │ GET /health (atlas_net)     │ read-only mounts                    │
│        └────────────────────────────►│ /proc, /mnt/data, thermal           ▼
│                                                                   /var/run/docker.sock
│   tools-gateway, tools-backend, charon, portfolio, jellyfin, ... (managed apps)
└────────────────────────────────────────────────────────────────────────────────┘
```

| Project | Role | What Oberon does with it |
| --- | --- | --- |
| **Atlas** | Watches everything and sends alerts | Reads `/api/v1/status`, `/api/v1/incidents` and `/api/v1/monitors/:id/history`. Sends host-health heartbeats (section 7). Atlas watches Oberon's `/health` |
| **Charon** | Voice standby bot | A managed app, so Oberon can show its logs and restart it. Same Discord stack, so Oberon copies Charon's code style |
| **Rhea** | Utility platform | A managed app made of several containers |
| **teleHook** | Telegram sender | Not used. Alerts belong to Atlas |

---

## 3. Goals, non-goals, anti-goals

**Goals**
- Diagnose and fix common problems from a phone in under a minute: status, logs, restart.
- Be **safe by construction**. Even a bug in Oberon, or a stolen Discord account with the Operator role, can't do more than restart listed apps.
- Match Rhea, Charon and Atlas in code and documentation quality. It's a portfolio piece.
- Add a new app in under 2 minutes: one config entry, then a restart.

**Non-goals** (never, or belongs to another project)
- Running arbitrary shell commands, `docker exec`, or opening a shell.
- Deploying, updating, pulling images, rebuilding or recreating containers. That belongs to a future **Janus**.
- Sending alerts. That belongs to **Atlas**.
- Editing files, `.env` values or configs on the server.
- Any access to MySQL, aaPanel, the `minecraft` database, `cloudflared` or the host OS.
- A web dashboard. Atlas already has the public page.
- Managing Charon's voice behaviour. Charon has its own commands.

**Anti-goals** (failure even if everything else works)
- Any path from Discord to running code on the host.
- Secrets showing up in Discord (in logs, errors or embeds).
- An accidental mass restart, a restart loop, or restarting the wrong app.
- Oberon becoming a second alert source that duplicates Atlas.
- Oberon breaking Atlas or any app when Oberon itself fails.

---

## 4. Who can do what

Three levels, each including everything below it:

| Level | Who | Can |
| --- | --- | --- |
| **Viewer** | Members with a role in `VIEWER_ROLE_IDS`. If that's empty, everyone in allowed channels | Atlas status, uptime and incidents, the app list, `/oberon help`, `/oberon ping` |
| **Operator** | Members with a role in `OPERATOR_ROLE_IDS` | Everything a Viewer can, plus logs, stats, host info, restart, the report on demand, the audit log, and integration actions |
| **Owner** | Discord user IDs in `OWNER_USER_IDS` (env, not roles, so a server admin can't grant themselves Owner) | Everything, plus start/stop, prune, lockdown/unlock, config reload and permission overview |

Rules:
- Commands work only in the guilds listed in `ALLOWED_GUILD_IDS`. Oberon leaves any other guild it gets added to and logs it.
- Commands work only in the channels listed in `ALLOWED_CHANNEL_IDS`. Elsewhere it replies "Use #ops" (ephemeral). Owners can use commands anywhere.
- **No DMs.** Commands sent by DM are refused.
- Permissions are **checked again when a button is pressed**, not just when the command started.
- Discord's own command permissions are set as a first layer (`setDefaultMemberPermissions`), but Oberon never relies on them: server admins can override them.

---

## 5. All commands

Commands are grouped under five top-level names. That avoids clashing with Charon's `/status` if both bots share a server, and keeps the slash menu tidy.

Legend: **V** Viewer · **O** Operator · **W** Owner · 🔒 needs confirmation · ⏱ has a cooldown · 👁 replies privately (ephemeral) by default · **Phase** = release phase (section 16).

### 5.1 `/atlas`: what Atlas sees (read-only)

| Command | Options | Level | Phase | What it does |
| --- | --- | --- | --- | --- |
| `/atlas status` | `group` (autocomplete, optional) | V | 1 | Overall state (operational / partial / major) and each monitor with a state dot, 24h uptime, latency and "since", grouped as on the status page. Down monitors are listed first. Includes a link to `status.yudistira.dev` |
| `/atlas monitor` | `monitor` (autocomplete) | V | 1 | One monitor in detail: state, uptime for 24h/7d/30d/90d, latency now and p95, a 24-hour text sparkline (`▁▂▃▅▇`), the last 3 incidents |
| `/atlas uptime` | `range` (`24h`, `7d`, `30d`, `90d`), `group` | V | 1 | Uptime table for every monitor over the range, sorted worst first |
| `/atlas incidents` | `days` (1–90, default 7), `monitor` | V | 1 | Recent incidents: monitor, start, end or "ongoing", duration and first error. Paginated with ◀ ▶ buttons |

If Atlas can't be reached, these reply "Atlas isn't answering" plus the error, and suggest `/app info atlas`.

### 5.2 `/app`: managed apps (Docker containers in `apps.yaml`)

| Command | Options | Level | Phase | What it does |
| --- | --- | --- | --- | --- |
| `/app list` | none | V | 1 | Every managed app: containers, running/healthy state, uptime and linked Atlas monitor state. Apps that Atlas reports down come first |
| `/app info` | `app` | O | 1 | Per container: state, Docker health, started at, restart count, image tag and short ID, memory limit, linked Atlas monitor. **No env vars, mounts, IPs or ports** |
| `/app logs` | `app`, `container` (if the app has several), `lines` (10–500, default 50), `since` (`5m`, `1h`, `24h`), `filter` (plain text, case-insensitive), `errors_only` (bool), `public` (bool, default false) | O | 1 (`filter`, `errors_only`: 2) | Log lines with secrets removed (section 10.5). Short output goes in a code block; anything over ~1,800 characters is attached as `<app>-<container>-<time>.log`. 👁 |
| `/app stats` | `app` (optional) | O | 1 | CPU %, memory used/limit, network in/out, block I/O. With no app, all managed containers sorted by CPU |
| `/app restart` | `app`, `container` (optional), `reason` (optional text, saved in the audit log) | O | 1 | 🔒 ⏱ Restarts the app's containers in the configured order, waits for Docker health, then waits for Atlas to report the linked monitor up. Edits the message with each step (section 6.2) |
| `/app events` | `app`, `hours` (default 24) | O | 2 | Docker events for the app's containers: starts, stops, restarts, health changes, OOM kills. Good for "why did it restart at 3am?" |
| `/app stop` | `app`, `reason` (**required**) | W | 2 | 🔒 ⏱ Stops the containers. Refused for protected apps (Atlas, Oberon, its proxy). The confirmation spells out "Atlas will report this as down" |
| `/app start` | `app` | W | 2 | Starts stopped containers. Waits for health, as restart does |

**Autocomplete for `app` and `monitor`:** apps or monitors that Atlas currently reports down or degraded are listed first, each with 🔴/🟡, then the rest alphabetically. Two taps on a phone after an alert.

### 5.3 `/host`: the server itself (read-only, except prune)

| Command | Options | Level | Phase | What it does |
| --- | --- | --- | --- | --- |
| `/host overview` | none | O | 2 | Host uptime, load average (1/5/15), memory and swap use, CPU temperature (if available), disk use of watched paths, Docker container counts (running/stopped/unhealthy) |
| `/host disk` | none | O | 2 | Each watched path (e.g. `/mnt/data`, `/`): used/free/total, % with a bar, ⚠️ above the warning threshold |
| `/host top` | `by` (`cpu`, `memory`), `limit` (default 10) | O | 2 | Top containers by CPU or memory, **including unmanaged ones**, shown by name only (no actions possible on unmanaged ones) |
| `/host docker` | none | O | 2 | Docker disk use: images, containers, volumes and build cache, plus how much can be reclaimed |
| `/host prune` | `what` (`images`, `build-cache`) | W | 3 | 🔒 ⏱ First shows what would be removed and how much space it frees (dry run). Runs only after confirmation. Never prunes volumes or containers |

### 5.4 `/oberon`: the bot itself

| Command | Options | Level | Phase | What it does |
| --- | --- | --- | --- | --- |
| `/oberon help` | `command` (optional) | V | 1 | Lists the commands the caller's level allows, with one line each, or details for one command |
| `/oberon ping` | none | V | 1 | Discord gateway latency, round trip, Atlas API latency and Docker proxy latency |
| `/oberon about` | none | V | 1 | Version, git commit, uptime, links to the repo, Atlas, Rhea and Charon, and "part of yudistira.dev" |
| `/oberon audit` | `limit` (default 20), `user`, `app` | O | 1 | Recent actions from the audit log: who, what, when, result |
| `/oberon permissions` | none | W | 1 | Shows the allowed guilds, channels, roles and owners, and which commands each level gets |
| `/oberon lockdown` | `reason` | W | 1 | **Kill switch.** All actions (restart, stop, start, prune, integration actions) are refused instantly until `/oberon unlock`. Read commands keep working. Survives restarts. Posted to `#ops-log` |
| `/oberon unlock` | none | W | 1 | 🔒 Lifts the lockdown |
| `/oberon reload` | none | W | 2 | Re-reads `apps.yaml` and validates it. If it's invalid, keeps the old config and shows the error |

### 5.5 `/report`: summaries

| Command | Options | Level | Phase | What it does |
| --- | --- | --- | --- | --- |
| `/report now` | `period` (`24h`, `7d`) | O | 2 | Posts the summary described in section 8, on demand |

### 5.6 Integration commands (phase 3, each one optional)

Each integration is off unless its env variables are set. Disabled integrations don't register their commands at all.

| Command | Level | What it does |
| --- | --- | --- |
| `/media now-playing` | O | Jellyfin: who's watching what, with progress, and whether it's transcoding or direct play |
| `/media latest` | V | Jellyfin: the last 10 items added |
| `/media scan` | O | 🔒 ⏱ Jellyfin: starts a library scan |
| `/arr queue` | O | Sonarr and Radarr: download queue with progress and ETA |
| `/arr upcoming` | V | Sonarr and Radarr: episodes and films due in the next 7 days |
| `/arr health` | O | Health warnings reported by Sonarr, Radarr, Prowlarr and Bazarr |
| `/mc status` | V | Minecraft: online/offline, players online with names, version, MOTD (Minecraft query protocol or the MineStatus API, read-only) |
| `/tunnel status` | O | Cloudflare Tunnel: connector health and connected edge locations, through the Cloudflare API with a **read-only** token |

### 5.7 Behaviour shared by every command

- Replies use embeds in the Atlas colour scheme (green up, yellow degraded, red down, grey unknown). State is always shown with a word as well as a colour.
- Times use Discord timestamps (`<t:unix:R>` and `<t:unix:f>`), so everyone sees their own local time.
- Anything slower than 2 seconds defers first ("Oberon is thinking…") and then edits.
- Errors are friendly and short ("Docker proxy didn't answer in 5s"). Full detail goes to the server log only, never stack traces in Discord.
- Every command is rate-limited per user (section 10.6).

---

## 6. How the main flows work

### 6.1 `/app logs rhea`

1. Check the guild, channel, level and lockdown state (logs are reads, so lockdown doesn't block them).
2. Resolve `rhea` to its containers from `apps.yaml`. With several containers and no `container` option, use the app's `defaultLogContainer`.
3. Call the proxy: `GET /containers/<name>/logs?stdout=1&stderr=1&tail=<n>&since=<ts>&timestamps=1`.
4. Decode Docker's multiplexed stream, apply `filter` / `errors_only`, then **redact** (section 10.5).
5. Reply privately: a code block, or a `.log` attachment if it's long. Note "3 values were hidden" when redaction happened.
6. Write an audit entry (logs viewed, app, line count). Reads aren't posted to `#ops-log` unless `LOG_READS_TO_CHANNEL=true`.

### 6.2 `/app restart rhea`

```
Operator: /app restart rhea reason:"API hung after deploy"
Oberon (ephemeral): ⚠️ Restart Rhea?
                    Containers: tools-backend → tools-gateway (in this order)
                    Atlas now: 🔴 API down (4 min) · 🟢 Website up
                    [ Restart ]  [ Cancel ]          (expires in 60s)
Operator: [Restart]
Oberon (public in #ops): 🔄 Restarting Rhea… requested by @dimas
   ✅ tools-backend restarted · healthy after 12s
   ✅ tools-gateway restarted · healthy after 4s
   ⏳ Waiting for Atlas…
   ✅ Atlas: API up · Website up (after 48s)
   Done in 1m 04s.
```

Steps:
1. Checks: guild, channel, Operator level, **not locked down**, app is managed, app isn't protected against restart, per-app cooldown (default 2 min) and global limit (default 10 restarts/hour).
2. Send the confirmation privately with the plan and Atlas's current view. The buttons carry a one-time ID and expire after `CONFIRM_TIMEOUT_SECONDS` (60).
3. On **Restart**: check permissions and lockdown **again**, mark the ID used (double-clicks do nothing), and write an audit entry with status `started`.
4. For each container in `restartOrder`: `POST /containers/<name>/restart?t=<stopTimeout>`. Then poll `GET /containers/<name>/json` until it's running and either Docker health is `healthy` or there's no healthcheck and it has run for 5s. Give up after `healthTimeoutSeconds` (default 90).
5. If the app has `atlasMonitors`, poll Atlas `/api/v1/status` every 10s until those monitors are `up`, for up to `atlasTimeoutSeconds` (default 180). Atlas needs 2 good checks in a row, so this usually takes 1–2 minutes.
6. Edit the public message after each step. Final result: ✅ done, ⚠️ restarted but Atlas still reports down, or ❌ failed at step X (with a short error).
7. Update the audit entry with result and duration, and post one line to `#ops-log`.
8. If a container fails to come back, **stop there**. Don't restart the rest, and say so clearly.

**Restarting Atlas itself** is allowed. Oberon skips the "wait for Atlas" step and checks Atlas's `/api/v1/health` instead.
**Oberon and its proxy are not in the managed list**, so Oberon can never restart or stop itself.

### 6.3 Lockdown

`/oberon lockdown reason:"possible token leak"` sets a flag in SQLite. From then on every action refuses with "Oberon is locked down by @owner: <reason>". Read commands still work. The flag survives restarts. Only `/oberon unlock`, by an Owner with confirmation, lifts it. Setting `READ_ONLY=true` in env does the same thing permanently, at the config level.

---

## 7. Host signals sent to Atlas

**Atlas sends all alerts**, but Atlas can't see the disk or Docker internals. So Oberon checks these every minute and reports them to **Atlas heartbeat monitors**. Atlas decides when to alert, following its own rules (3 failures before down, no spam, recovery messages).

| Atlas heartbeat monitor (added to Atlas's `monitors.yaml`, config only) | Oberon sends `status=fail&msg=…` when | Otherwise |
| --- | --- | --- |
| `host-disk` | Any watched path is above `DISK_FAIL_PERCENT` (default 90%) | A normal heartbeat |
| `host-containers` | A managed container is `unhealthy`, has exited unexpectedly, was OOM-killed, or restarted 3+ times in 10 min (a restart loop) | A normal heartbeat |
| `oberon` (HTTP, not heartbeat) | Atlas checks Oberon's `/health` itself | n/a |

- Each fail message is short and has no secrets ("disk /mnt/data 93%", "tools-worker restarting in a loop").
- If Oberon dies, the heartbeats stop and Atlas reports `host-disk` and `host-containers` as down, so a dead Oberon is noticed too.
- Each heartbeat monitor has its own token (`ATLAS_HB_HOST_DISK_TOKEN`, `ATLAS_HB_HOST_CONTAINERS_TOKEN`), matching Atlas's heartbeat design.
- These are **public: false** in Atlas by default, so they don't appear on the status page. The owner decides.
- `HOST_SIGNALS_ENABLED=false` turns this off.

---

## 8. Daily report

A scheduled summary, not an alert. **Off by default** (`REPORT_ENABLED=false`).

- Posted to `REPORT_CHANNEL_ID` at `REPORT_TIME` (default `08:00`) in `REPORT_TIMEZONE` (default `Asia/Jakarta`).
- Contents:
  - overall uptime for the last 24h, and the worst monitor
  - incidents in the last 24h (count, longest, any still ongoing)
  - actions taken through Oberon (restarts, stops, starts, with who did them)
  - containers that restarted on their own (from Docker events)
  - disk use of watched paths, with the change since yesterday
  - the top 3 containers by average memory
- `/report now` posts the same summary on demand.
- Skipped quietly if Atlas can't be reached (the report says which parts are missing).

---

## 9. Integrations

Phase 3. Each integration is a separate module that's only loaded and registered when its env variables are present. All of them are **read-only**, except `/media scan`.

| Integration | Needs | Notes |
| --- | --- | --- |
| Jellyfin | `JELLYFIN_URL` (internal, e.g. `http://jellyfin:8096`), `JELLYFIN_API_KEY` | Oberon must share a Docker network with Jellyfin (`media-net`, which already exists as external) |
| Sonarr / Radarr / Prowlarr / Bazarr | `<APP>_URL`, `<APP>_API_KEY` each | `media-net`. Read-only endpoints only |
| Minecraft | `MC_HOST`, `MC_PORT`, or `MINESTATUS_API_URL` | Query or status protocol only. **Never** RCON |
| Cloudflare Tunnel | `CF_ACCOUNT_ID`, `CF_TUNNEL_ID`, `CF_API_TOKEN` (scope: *Cloudflare Tunnel: Read* only) | Reports connector health. No write scopes |

API keys are never shown in replies or logs, and they're included in the redaction list (section 10.5).

---

## 10. Safety design

This is the most important section, and it's what makes Oberon a credible portfolio piece. The docs must include it as a threat model.

### 10.1 Docker access through a strict proxy

Oberon **never** mounts `/var/run/docker.sock`. A separate proxy container mounts it **read-only** and allows only exact method + path patterns.

- **Use a proxy that filters by method and path regex,** such as [`wollomatic/socket-proxy`](https://github.com/wollomatic/socket-proxy). **Do not use a proxy that only toggles whole API sections** (like `tecnativa/docker-socket-proxy` with `POST=1`). In those, allowing POST on the containers section also allows `POST /containers/create`, and with it a privileged container that mounts the host root, which means full control of the server.
- Allowed requests (the builder verifies exact regexes against the Docker API version on the server):

| Method | Path | Used for | Phase |
| --- | --- | --- | --- |
| GET | `/_ping`, `/version` | health, ping | 1 |
| GET | `/containers/json` | list, top, host signals | 1 |
| GET | `/containers/{name}/json` | info, restart health polling | 1 |
| GET | `/containers/{name}/logs` | logs | 1 |
| GET | `/containers/{name}/stats` (`stream=false`) | stats, top | 1 |
| POST | `/containers/(<managed names>)/restart` | restart | 1 |
| GET | `/events` (bounded with `since`/`until`) | events, restart-loop detection, report | 2 |
| GET | `/system/df` | `/host docker` | 2 |
| POST | `/containers/(<managed names>)/(start\|stop)` | start, stop | 2 |
| POST | `/images/prune`, `/build/prune` | prune | 3 |

- Managed container names are **written into the proxy's allow-list regex**, so even a bug in Oberon can't restart something unlisted. Everything else returns 403. That includes `/containers/create`, `/exec`, `/containers/*/exec`, `/containers/*/archive`, `/images/create`, `/volumes`, `/networks`, `/swarm`, `/plugins`, `/build`, `DELETE` of any kind, and `/containers/*/update`.
- **A test must prove** that create, exec, archive, kill, delete and a restart of an unlisted container are all denied by the real proxy config (section 14).
- The proxy sits on a private `internal: true` Docker network shared only with Oberon. It publishes no ports and has `read_only`, `no-new-privileges`, and a memory limit.

### 10.2 Discord-side controls

- Guild allow-list, channel allow-list, no DMs, three levels (section 4).
- Permissions checked again when a button is pressed. Buttons expire after 60s and only work once.
- Owner is set by user ID in env, so it can't be granted through Discord roles.
- Destructive actions (stop, prune, unlock) need confirmation and, for stop, a reason.

### 10.3 Limits on actions

- Per-app restart cooldown (default 120s), a global limit of 10 restarts per hour, and a cooldown on stop/start.
- A **protected** flag per app (`protect: [stop]` or `[restart, stop]`). Atlas is protected from stop by default.
- Lockdown kill switch (section 6.3) and `READ_ONLY=true`.
- Oberon and its proxy are never managed.

### 10.4 Audit

- Every action, and every refused action, goes to SQLite: time, user ID and tag, guild, channel, command, options, result, duration, and the reason given.
- Actions are also posted to `#ops-log` (`AUDIT_CHANNEL_ID`). If that channel can't be posted to, the action still runs and the failure is logged.
- Audit entries are kept for 400 days.

### 10.5 Secret redaction (logs and any text shown in Discord)

Before anything from a container reaches Discord, replace matches with `[redacted]`:
- Discord bot tokens, `Bearer …`, `Basic …`, JWTs (`eyJ…`)
- `KEY=value` pairs where the key contains `TOKEN`, `SECRET`, `PASSWORD`, `PASS`, `API_KEY`, `APIKEY`, `PRIVATE`, `CREDENTIAL` or `DATABASE_URL`
- URLs with credentials (`scheme://user:pass@host`)
- Long high-entropy strings (≥32 characters of base64 or hex) on lines that look like config
- Discord webhook URLs, Telegram bot tokens
- Every value from Oberon's own env marked secret, plus any extra patterns in `REDACT_PATTERNS`

Redaction must be **tested with real-looking samples**. When in doubt, hide it.

### 10.6 Rate limits

- Per user: 5 commands per 10 seconds, after which Oberon replies "slow down" (ephemeral).
- Docker and Atlas calls have timeouts (5s by default; logs 15s; restart steps have their own timeouts).
- Only one action per app runs at a time. A second restart while one is running gets "already restarting, started by @x".

### 10.7 Threat model summary (to expand in the docs)

| Threat | What stops it |
| --- | --- |
| A stolen Operator account | Can only restart listed apps, with cooldowns and a global limit. Everything is audited. The Owner can lock down |
| A stolen Owner account | Can additionally stop, start and prune images. Still no exec, create, file or host access |
| Oberon's Discord token leaked | The attacker can post as Oberon and see the commands people send it, but **can't touch the server**: actions only run inside Oberon's container, and the proxy isn't reachable from outside. Rotate the token in the Developer Portal |
| A bug or RCE in Oberon | The proxy's allow-list caps the damage at the actions above. Container is non-root, `read_only`, `no-new-privileges` |
| Secrets in logs | Redaction, private replies by default |
| Discord outage | Oberon is unusable, and the server is unaffected. Atlas alerts still go out (webhooks) once Discord recovers |
| A mis-click | Confirmation, expiry, a plan shown before acting, cooldowns |

---

## 11. Architecture

- **Language and runtime:** TypeScript, Node 24, **npm** (same as Charon, since this is a single-package bot, not a monorepo).
- **Discord:** discord.js 14. Intents: `Guilds` only (no message content, no members, no presences).
- **Docker:** plain HTTP calls to the proxy (`http://oberon-docker-proxy:2375`) using Node's `fetch`/`undici`, with small typed wrappers and Zod-checked responses. No dockerode needed. The builder may choose otherwise and record why.
- **Atlas:** typed client for `/api/v1/status`, `/incidents`, `/monitors/:id/history` and heartbeat push, reusing the response shapes from Atlas's `shared` package (copied or vendored, since the repos are separate).
- **Storage:** SQLite (better-sqlite3, WAL) for the audit log, cooldowns, lockdown flag, used button IDs and report state. File at `/app/data/oberon.db`.
- **Config:** `config/apps.yaml` (managed apps) plus env variables, both validated with Zod at startup. Clear error naming the field, exit code 1, secrets never printed. Same approach as Charon's `config.ts`.
- **Logging:** pino, JSON, with redaction of secret fields.
- **Health:** `GET /health` on `HEALTH_PORT` (default 8080), the same shape as Charon's: `{ status: ok|degraded|down, service: "oberon", timestamp, gateway, dockerProxy, atlas, uptimeSeconds }`. `degraded` when Atlas or the proxy can't be reached, `down` when the Discord gateway isn't ready.
- **Pure logic** (no I/O, heavily tested): permission checks, cooldown and rate-limit decisions, restart plan building, the autocomplete order, redaction, log filtering, Docker log stream decoding, the host-signal decisions, the report builder, duration parsing (`5m`, `1h`).

**Suggested layout:**
```
src/
  index.ts              startup, shutdown, wiring
  config/               env.ts, apps.ts (Zod)
  discord/              client, command registry, interaction router, embeds, pagination, confirm
  commands/             atlas/, app/, host/, oberon/, report/, integrations/
  core/                 permissions, cooldown, ratelimit, restart-plan, redact, logfilter, duration, autocomplete-order
  docker/               proxy client, log-stream decoder, types
  atlas/                api client, heartbeat pusher
  host/                 proc readers, disk (statfs), thermal
  signals/              host-signal loop → Atlas heartbeats
  report/               builder, scheduler
  storage/              db, migrations, audit, state
  health/               /health server
test/                   mirrors src/
deploy/                 docker-compose.yml, socket-proxy allow-list
config/apps.yaml
```

---

## 12. Configuration

### 12.1 `config/apps.yaml` (draft: the builder must check real container names with `docker ps`)

```yaml
defaults:
  restartCooldownSeconds: 120
  stopTimeoutSeconds: 10
  healthTimeoutSeconds: 90
  atlasTimeoutSeconds: 180

apps:
  - id: rhea
    name: Rhea
    containers: [tools-backend, tools-gateway]   # tools-redis / tools-worker only if the worker profile runs
    restartOrder: [tools-backend, tools-gateway]
    defaultLogContainer: tools-backend
    atlasMonitors: [rhea-api, rhea-web]

  - id: charon
    name: Charon
    containers: [charon]
    atlasMonitors: [charon]

  - id: atlas
    name: Atlas
    containers: [atlas]
    protect: [stop]

  - id: portfolio
    name: Portfolio
    containers: [portfolio]
    atlasMonitors: [portfolio]

  - id: jellyfin
    name: Jellyfin
    containers: [jellyfin]
    atlasMonitors: [jellyfin]

  - id: arr
    name: Media automation
    containers: [sonarr, radarr, bazarr, prowlarr, flaresolverr]

  # Add after checking names on the server:
  # - id: filebrowser       atlasMonitors: [filebrowser]
  # - id: telehook          atlasMonitors: [telehook]
  # - id: dungeontheory     atlasMonitors: [dungeontheory]
  # - id: minestatus        atlasMonitors: [minestatus-web, minestatus-api]
```

Rules: `id` is a slug; every container in `restartOrder` must be in `containers`; every `atlasMonitors` id is checked against Atlas at startup (a warning if missing, not a crash); a container can belong to one app only; `oberon` and `oberon-docker-proxy` are rejected; the `tools-migrate` one-shot container is rejected. Changing `apps.yaml` also means **regenerating the proxy allow-list**: provide a script, `npm run proxy:allowlist`, that prints it from `apps.yaml`, and a test that fails if they're out of sync.

### 12.2 Environment variables (`.env.example` must list every one with a comment)

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN` | required | Bot token |
| `DISCORD_CLIENT_ID` | required for deploy | Application ID |
| `ALLOWED_GUILD_IDS` | required | Comma-separated |
| `ALLOWED_CHANNEL_IDS` | required | Where commands work |
| `VIEWER_ROLE_IDS` | empty = everyone in allowed channels | |
| `OPERATOR_ROLE_IDS` | required | |
| `OWNER_USER_IDS` | required | User IDs, not roles |
| `AUDIT_CHANNEL_ID` | empty = audit to DB only | `#ops-log` |
| `LOG_READS_TO_CHANNEL` | `false` | Also post log/info reads |
| `READ_ONLY` | `false` | Turns off all actions |
| `CONFIRM_TIMEOUT_SECONDS` | `60` | |
| `GLOBAL_RESTART_LIMIT_PER_HOUR` | `10` | |
| `DOCKER_PROXY_URL` | `http://oberon-docker-proxy:2375` | |
| `DOCKER_TIMEOUT_MS` | `5000` | |
| `ATLAS_URL` | `http://atlas:3000` | Over `atlas_net` |
| `ATLAS_PUBLIC_URL` | `https://status.yudistira.dev` | For links in embeds |
| `HOST_SIGNALS_ENABLED` | `true` | Section 7 |
| `ATLAS_HB_HOST_DISK_TOKEN`, `ATLAS_HB_HOST_CONTAINERS_TOKEN` | empty = that signal off | |
| `DISK_WATCH_PATHS` | `/host/root,/host/mnt/data` | Paths inside the container (read-only mounts) |
| `DISK_WARN_PERCENT` / `DISK_FAIL_PERCENT` | `80` / `90` | ⚠️ in embeds / fail to Atlas |
| `REPORT_ENABLED`, `REPORT_CHANNEL_ID`, `REPORT_TIME`, `REPORT_TIMEZONE` | `false`, empty, `08:00`, `Asia/Jakarta` | Section 8 |
| `REDACT_PATTERNS` | empty | Extra regexes, comma-separated |
| `HEALTH_PORT` / `HEALTH_HOST` | `8080` / `0.0.0.0` | `0` turns it off |
| `DATABASE_PATH` | `/app/data/oberon.db` | |
| `LOG_LEVEL` | `info` | |
| Integration variables | empty = off | Section 9 |

---

## 13. Deployment

- `Dockerfile`: multi-stage `node:24-slim` (better-sqlite3 needs build tools in the build stage only), prod dependencies only, non-root `node` user, a `HEALTHCHECK` using Node's `fetch` against `/health`.
- `deploy/docker-compose.yml`, project `oberon`:
  - **`oberon`**: `restart: unless-stopped`, `init: true`, `read_only: true` with `tmpfs: /tmp`, `no-new-privileges`, `mem_limit: 256m`, `cpus: 0.5`, rotated json-file logs, **no published ports**.
    - Volumes: `/mnt/data/oberon:/app/data` (SQLite), `../config/apps.yaml:/app/config/apps.yaml:ro`, `/proc:/host/proc:ro` (load, memory, uptime), `/:/host/root:ro` **only for statfs** (or bind just the paths to watch, which the builder should prefer if statfs works on them), `/mnt/data:/host/mnt/data:ro`, `/sys/class/thermal:/host/thermal:ro` (optional).
    - Networks: `oberon_internal` (with the proxy), `atlas_net` (to reach Atlas, and so Atlas can check `/health`), `media-net` (only if integrations are on).
  - **`oberon-docker-proxy`**: the method + path allow-list proxy, `/var/run/docker.sock:/var/run/docker.sock:ro`, network `oberon_internal` only (`internal: true`), no ports, `read_only`, `no-new-privileges`, `mem_limit: 64m`.
- Add to Atlas's `monitors.yaml` (config only, no Atlas code changes): `oberon` (HTTP, `http://oberon:8080/health`, `jsonStatusField: status`), `host-disk` and `host-containers` (heartbeat, `public: false`).
- Slash commands are registered with `npm run deploy-commands` (guild-scoped from `ALLOWED_GUILD_IDS`, so they appear instantly), same as Charon.
- CI on GitHub Actions: typecheck, lint, test, build, Docker image build, plus the proxy allow-list sync test.
- One-time server steps documented: `mkdir /mnt/data/oberon && chown 1000:1000`, create the Discord app and invite it with scopes `bot applications.commands` and **no** extra permissions beyond *Send Messages*, *Embed Links*, *Attach Files* and *Use Application Commands*, create the `#ops` and `#ops-log` channels and the `Ops` role, add the Atlas monitors.

---

## 14. Testing

`npm run check` = typecheck + lint (0 warnings) + test + build. It must pass before anything is called done.

Must be covered:
- **Permissions:** every command × every level; guild, channel and DM rules; re-check when a button is pressed; Owner by ID only.
- **Lockdown and `READ_ONLY`:** actions refused, reads allowed, survives restart.
- **Restart flow** (with a fake proxy and a fake Atlas): order respected; stops at the first failed container; health timeout; Atlas timeout gives ⚠️; Atlas self-restart path; cooldown; global limit; concurrent restart refused; expired and reused buttons do nothing.
- **Proxy allow-list against the real proxy image** (an integration test using Docker in CI): allowed calls pass; `containers/create`, `exec`, `archive`, `kill`, `DELETE`, `update`, and restarting an unlisted container all return 403. `apps.yaml` and the allow-list stay in sync.
- **Redaction:** every pattern in section 10.5 with realistic samples, plus no false redaction of normal log lines (timestamps, UUIDs in short form, HTTP paths).
- **Docker log stream decoding:** multiplexed stdout/stderr frames, partial frames, TTY containers.
- **Host signals:** disk thresholds, restart-loop detection window, unhealthy and OOM detection, heartbeat payloads, and no secrets in messages.
- **Autocomplete order:** down → degraded → alphabetical; partial input matching.
- **Atlas client:** Atlas down, slow, or returning bad JSON gives a friendly reply, never a crash.
- **Report builder:** with full data and with missing parts.
- **Config validation:** every rule in section 12.1, plus env errors.
- **Health endpoint:** ok, degraded, down.

---

## 15. Docs and portfolio

Same standard as Rhea, Charon and Atlas:
- `README.md`: a dark/light hero SVG (Oberon theme, Uranus's pale-blue colouring and a crown or court motif, not copied from anything), badges, what it does, a demo GIF or screenshots of a restart flow, the command table, the safety design summary, a mermaid architecture diagram, setup, adding an app, env table, limits, and links to Atlas, Charon and Rhea. Footer "Oberon · part of yudistira.dev".
- `AGENTS.md` (Rhea's format) and `CLAUDE.md` (a pointer).
- `docs/`: architecture, **threat-model.md** (section 10 expanded: assets, attackers, trust boundaries, mitigations, accepted risks), commands.md (the full reference), deployment.md, adding-an-app.md, decisions.md.
- `docs/portfolio/SUMMARY.md` in the portfolio's format.
- Discord app description, in the same style as Charon's:
  ```
  The king who keeps the court in order. 👑

  Oberon runs your home server from Discord: check status, read logs, see what's eating memory, and restart a broken app with one confirmation. Every action is checked, limited and logged.

  Oberon · part of yudistira.dev
  status.yudistira.dev
  ```
- Add Oberon (Uranus) to the "Assigned Projects" table in `solar-system-moons-names.md`.

---

## 16. Release phases

All features above are in scope. Phases set the order, so each phase is shippable and useful on its own.

| Phase | Contents | Done when |
| --- | --- | --- |
| **1: core** | `/atlas *`, `/app list/info/logs/stats/restart`, `/oberon help/ping/about/audit/permissions/lockdown/unlock`, permission levels, confirmation, cooldowns, rate limits, redaction, audit log, the proxy with its phase-1 allow-list, `/health`, Atlas monitoring Oberon, docs, CI | The owner can diagnose and restart Rhea from a phone, and the proxy deny test passes |
| **2: host and control** | `/app events/stop/start`, `/app logs` filter and errors-only, `/host overview/disk/top/docker`, `/oberon reload`, host signals to Atlas, daily report and `/report now` | Disk and restart-loop problems reach Discord through Atlas |
| **3: integrations** | `/media *`, `/arr *`, `/mc status`, `/tunnel status`, `/host prune` | Each integration works when configured and is invisible when not |

---

## 17. Open questions

Defaults apply if unanswered:

1. **Which Discord server?** The same one as Charon, or a private ops server? (Default: works in either. Commands are namespaced, so there's no clash with Charon's `/status`.)
2. **Who gets the Operator role** besides the owner? (Default: owner only.)
3. **Real container names** on the server for File Browser, teleHook, Dungeon Theory and MineStatus (`docker ps --format '{{.Names}}'`). (Default: leave them commented out.)
4. **Which disk paths to watch?** (Default: `/` and `/mnt/data`.)
5. **Daily report: on or off,** and at what time? (Default: off; 08:00 Jakarta time when on.)
6. **Phase 3 integrations wanted** (Jellyfin, *arr, Minecraft, Cloudflare)? Each needs an API key. (Default: none until asked.)

---

## 18. Approaches considered

| Approach | Trade-off | Decision |
| --- | --- | --- |
| **Oberon also sends alerts, with buttons** (Atlas sends events to Oberon) | Buttons on alerts are convenient, but it means two alert paths and Atlas code changes | **Rejected by the owner.** Atlas keeps alerts. Autocomplete puts down apps first, which recovers most of the convenience |
| **Mount the Docker socket directly in Oberon** | Simplest, but any bug means full control of the host | Rejected |
| **Section-toggle socket proxy** (`tecnativa`, `POST=1`) | Popular, but allows `containers/create`, which gives full control of the host | Rejected |
| **Method + path allow-list proxy, with container names in the regex** | A bit more setup, but caps the damage even if Oberon is compromised | **Chosen** |
| **Run commands over SSH on the host** | Flexible, but it's arbitrary command execution by design | Rejected |
| **A web dashboard instead of Discord** | Needs login (Kerberos) and duplicates Atlas | Rejected; Discord is the interface |
