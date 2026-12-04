# Oberon — Portfolio Summary

- **Name:** Oberon (`yudistira.dev` infrastructure suite)
- **Role:** Discord control room for diagnosing and safely recovering home-server services from mobile or desktop.
- **Stack:** TypeScript, Node.js 24, `discord.js` v14, SQLite (`better-sqlite3`), Zod, Pino, Docker, `wollomatic/socket-proxy`, GitHub Actions.
- **Key Engineering Highlights:**
  - **Defense-in-depth Docker boundary:** Never mounts `/var/run/docker.sock`; delegates to a read-only socket proxy enforcing HTTP method + path regexes pinned to `config/apps.yaml` (verified by CI container integration tests).
  - **Zero-trust command execution:** Guild/channel/role/owner-ID checks on invocation and re-checked on button press, single-use SQLite confirmation tokens, per-app cooldowns, global hourly restart cap, and persistent `/oberon lockdown`.
  - **Secret-safe output:** Multi-layer redaction engine stripping tokens, credentials, and high-entropy config values from container logs and error messages before Discord delivery.
  - **Clean Atlas integration:** Zero modifications to Atlas; consumes public `/api/v1/*` endpoints and pushes host disk/container health heartbeats.
