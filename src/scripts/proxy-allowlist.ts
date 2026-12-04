import fs from 'node:fs';
import path from 'node:path';
import { loadAppsConfig } from '../config/apps.js';
import { buildProxyAllowlist } from '../core/proxy-allowlist.js';

const APPS_PATH = process.env.APPS_CONFIG_PATH || 'config/apps.yaml';
const ALLOWLIST_JSON_PATH = 'deploy/socket-proxy.allowlist.json';
const COMPOSE_PATH = 'deploy/docker-compose.yml';

function syncComposeFile(composeText: string, allowGET: string, allowPOST: string): string {
  const getRegex = /^(\s*- '-allowGET=).+(')$/m;
  const postRegex = /^(\s*- '-allowPOST=).+(')$/m;

  if (!getRegex.test(composeText) || !postRegex.test(composeText)) {
    throw new Error(
      `Could not find -allowGET= or -allowPOST= entries in ${COMPOSE_PATH}`,
    );
  }

  return composeText
    .replace(getRegex, `$1${allowGET}$2`)
    .replace(postRegex, `$1${allowPOST}$2`);
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const writeMode = args.has('--write');
  const checkMode = args.has('--check');

  const appsConfig = loadAppsConfig(APPS_PATH);
  const spec = buildProxyAllowlist(appsConfig);
  const jsonContent = `${JSON.stringify(spec, null, 2)}\n`;

  if (writeMode) {
    fs.mkdirSync(path.dirname(ALLOWLIST_JSON_PATH), { recursive: true });
    fs.writeFileSync(ALLOWLIST_JSON_PATH, jsonContent, 'utf8');
    if (fs.existsSync(COMPOSE_PATH)) {
      const composeRaw = fs.readFileSync(COMPOSE_PATH, 'utf8');
      const updated = syncComposeFile(composeRaw, spec.allowGET, spec.allowPOST);
      fs.writeFileSync(COMPOSE_PATH, updated, 'utf8');
    }
    console.log(`Updated ${ALLOWLIST_JSON_PATH} and synced ${COMPOSE_PATH}.`);
    return;
  }

  if (checkMode) {
    if (!fs.existsSync(ALLOWLIST_JSON_PATH)) {
      console.error(`Missing ${ALLOWLIST_JSON_PATH}. Run: pnpm run proxy:allowlist -- --write`);
      process.exit(1);
    }
    const existingJson = fs.readFileSync(ALLOWLIST_JSON_PATH, 'utf8').replace(/\r\n/g, '\n');
    if (existingJson !== jsonContent) {
      console.error(`${ALLOWLIST_JSON_PATH} is out of sync with ${APPS_PATH}. Run: pnpm run proxy:allowlist -- --write`);
      process.exit(1);
    }
    if (fs.existsSync(COMPOSE_PATH)) {
      const composeRaw = fs.readFileSync(COMPOSE_PATH, 'utf8');
      const expectedCompose = syncComposeFile(composeRaw, spec.allowGET, spec.allowPOST);
      if (composeRaw !== expectedCompose) {
        console.error(`${COMPOSE_PATH} is out of sync with ${APPS_PATH}. Run: pnpm run proxy:allowlist -- --write`);
        process.exit(1);
      }
    }
    console.log('Proxy allowlist and docker-compose.yml are in sync with config/apps.yaml.');
    return;
  }

  console.log(jsonContent);
}

main();
