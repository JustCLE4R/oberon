# Architecture Decisions

## ADR-001: Method + Path Allow-List Proxy (`wollomatic/socket-proxy`)
- **Decision**: Route Docker API calls through `wollomatic/socket-proxy` with explicit `-allowGET` and `-allowPOST` regexes containing managed container names.
- **Rejected**: Direct `/var/run/docker.sock` mount (RCE = host root) and section-toggle proxies like `tecnativa/docker-socket-proxy` with `POST=1` (permits `POST /containers/create`, which allows mounting `/`).

## ADR-002: Atlas Owns All Alerts
- **Decision**: Oberon never sends alert webhooks. It only reads Atlas's public API and pushes host-disk/host-container heartbeats to Atlas.
- **Benefit**: Single source of truth for alert routing, deduplication, and recovery notifications with zero code changes in Atlas.

## ADR-003: Plain `fetch` + Zod over `dockerode`
- **Decision**: Use Node 24's built-in `fetch` with `AbortSignal.timeout` and Zod schemas to parse only safe fields.
- **Benefit**: Minimal dependencies, strict runtime validation, and explicit omission of container `Env`, `Mounts`, and `NetworkSettings`.

## ADR-004: SQLite (`better-sqlite3`, WAL) for Audit & State
- **Decision**: Store audit entries (400-day retention), persistent lockdown state, cooldowns, and single-use confirmation tokens in SQLite.
- **Benefit**: Zero external database dependency and atomic single-use confirmation transactions.
