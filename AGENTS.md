# AGENTS.md — Oberon

Guidelines for AI coding agents working in `oberon`.

## Project Overview

Oberon is a TypeScript (Node 24, ESM, `discord.js` v14) Discord ops bot for the `yudistira.dev` home server. It provides read/diagnose/restart workflows over Discord while enforcing strict safety boundaries via `wollomatic/socket-proxy`, Zod-validated config, SQLite audit logging, and secret redaction.

## Commands

- `pnpm run typecheck` — TypeScript check (`tsc --noEmit`)
- `pnpm run lint` — ESLint (`eslint . --max-warnings=0`)
- `pnpm run test` — Vitest unit & integration suite
- `pnpm run build` — Compile `src/` to `dist/`
- `pnpm run check` — Runs `typecheck`, `lint`, `test`, and `build` (must pass before finishing work)
- `pnpm run proxy:allowlist -- --write` — Regenerate `deploy/socket-proxy.allowlist.json` and sync `deploy/docker-compose.yml` from `config/apps.yaml`
- `pnpm run proxy:allowlist -- --check` — Verify allow-list sync

## Key Conventions

1. **ESM imports**: Always use `.js` extensions on relative imports (`import { Redactor } from '../core/redact.js'`).
2. **Strict TypeScript & ESLint**: Zero warnings allowed; use `import type` / inline `type` imports.
3. **Never mount `/var/run/docker.sock` into Oberon**: All Docker calls go through `DockerProxyClient` to `oberon-docker-proxy`.
4. **Never expose secrets, env vars, mounts, or IPs**: `/app info` intentionally strips sensitive fields; all logs and error text pass through `Redactor`.
5. **Keep `config/apps.yaml` and proxy allow-list synced**: Whenever managed containers change, run `pnpm run proxy:allowlist -- --write`.
6. **Tests first-class**: Any new pure logic in `src/core/` or client behavior must have Vitest coverage under `test/`.
