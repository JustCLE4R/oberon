# Command Reference

Legend: **V** = Viewer · **O** = Operator · **W** = Owner · 🔒 = Confirmation required · ⏱ = Cooldown · 👁 = Ephemeral by default.

## `/atlas`

- `/atlas status [group]` (**V**) — Overall system state and grouped monitor list, down monitors first.
- `/atlas monitor <monitor>` (**V**) — Uptime (24h/7d/30d/90d), latency + p95, 24h sparkline, last 3 incidents.
- `/atlas uptime [range] [group]` (**V**) — Uptime table sorted worst first.
- `/atlas incidents [days] [monitor]` (**V**) — Paginated recent incidents.

## `/app`

- `/app list` (**V**) — Managed apps, container states, and linked Atlas monitors.
- `/app info <app>` (**O**) — Safe container metadata (omits env vars, mounts, IPs, ports).
- `/app logs <app> [container] [lines] [since] [filter] [errors_only] [public]` (**O**, 👁) — Redacted logs inline or `.log` attachment.
- `/app stats [app]` (**O**) — CPU %, memory, network, and block I/O.
- `/app restart <app> [container] [reason]` (**O**, 🔒, ⏱) — Ordered restart + Docker health + Atlas monitor check.
- `/app events <app> [hours]` (**O**) — Container lifecycle events.
- `/app stop <app> <reason>` (**W**, 🔒, ⏱) — Stop app containers (refused for `protect: [stop]`).
- `/app start <app>` (**W**, ⏱) — Start stopped app containers and wait for health.

## `/host`

- `/host overview` (**O**) — Uptime, load average, memory/swap, thermal sensors, watched disks, Docker counts.
- `/host disk` (**O**) — Disk usage bars and warning indicators for watched paths.
- `/host top [by] [limit]` (**O**) — Top containers (including unmanaged, read-only) by CPU or memory.
- `/host docker` (**O**) — Docker disk usage and reclaimable space.
- `/host prune <what>` (**W**, 🔒) — Dry-run then prune `images` or `build-cache` (never volumes/containers).

## `/oberon`

- `/oberon help [command]` (**V**) — Commands visible at caller's permission level.
- `/oberon ping` (**V**) — Gateway, round-trip, Atlas, and Docker proxy latency.
- `/oberon about` (**V**) — Version, commit, uptime, and ecosystem links.
- `/oberon audit [limit] [user] [app]` (**O**) — Query SQLite audit log.
- `/oberon permissions` (**W**) — Guilds, channels, roles, owners, and safety state.
- `/oberon lockdown <reason>` (**W**) — Persistent kill switch blocking all mutations.
- `/oberon unlock` (**W**, 🔒) — Lift lockdown after confirmation.
- `/oberon reload` (**W**) — Re-read and validate `config/apps.yaml`.

## `/report`

- `/report now [period]` (**O**) — Generate 24h or 7d summary report on demand.

## Phase 3 Integrations (registered only when configured)

- `/media now-playing` (**O**), `/media latest` (**V**), `/media scan` (**O**, 🔒, ⏱)
- `/arr queue` (**O**), `/arr upcoming` (**V**), `/arr health` (**O**)
- `/mc status` (**V**)
- `/tunnel status` (**O**)
