# Deployment Guide

## 1. One-Time Host Setup

Create the persistent SQLite directory owned by the non-root `node` UID (`1000`):

```bash
sudo mkdir -p /mnt/data/oberon
sudo chown 1000:1000 /mnt/data/oberon
```

Check the Docker socket's group ID. `oberon-docker-proxy` runs as `nobody` with this group, and `deploy/docker-compose.yml` defaults to `996`:

```bash
stat -c '%g' /var/run/docker.sock
```

If it is not `996`, set it when starting the stack, e.g. `DOCKER_GID=999 docker compose -f deploy/docker-compose.yml up -d`. Otherwise the proxy fails with `connect: permission denied`.

Verify Docker networks exist:

```bash
docker network inspect atlas_net >/dev/null 2>&1 || docker network create atlas_net
```

## 2. Discord Application Setup

1. Create an application in the Discord Developer Portal and copy `DISCORD_TOKEN` and `DISCORD_CLIENT_ID`.
2. Invite the bot with scopes `bot applications.commands` and minimal permissions:
   - View Channels
   - Send Messages
   - Embed Links
   - Attach Files
   - Use Application Commands
3. Create `#ops` and `#ops-log` channels; populate `ALLOWED_GUILD_IDS`, `ALLOWED_CHANNEL_IDS`, `OWNER_USER_IDS`, and `AUDIT_CHANNEL_ID` in `.env`.
4. Optional: create an `Ops` role for trusted operators and put its ID in `OPERATOR_ROLE_IDS`. Leave it empty to keep Operator commands to owners only. Never use the guild ID there: it is the `@everyone` role.

## 3. Sync Allow-List & Register Slash Commands

```bash
pnpm install --frozen-lockfile
pnpm run proxy:allowlist -- --write
pnpm run deploy-commands
```

## 4. Atlas Monitors

Add the entries in `deploy/atlas-monitors.snippet.yaml` to Atlas's `monitors.yaml` and set `ATLAS_HB_HOST_DISK_TOKEN` and `ATLAS_HB_HOST_CONTAINERS_TOKEN` in `.env`.

## 5. Start the Stack

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```
