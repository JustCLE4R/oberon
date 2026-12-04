import { type AppsConfig, getAllManagedContainers } from '../config/apps.js';

export interface ProxyAllowlistSpec {
  version: 1;
  managedContainers: string[];
  allowGET: string;
  allowPOST: string;
  composeCommandArgs: string[];
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildProxyAllowlist(config: AppsConfig): ProxyAllowlistSpec {
  const managedContainers = [...getAllManagedContainers(config)].sort();
  const escapedNames = managedContainers.map(escapeRegexLiteral);
  const nameAlternation = escapedNames.join('|');

  // wollomatic/socket-proxy anchors allowGET/allowPOST with ^ and $ internally,
  // and matches against URL path (and query string). We keep read routes explicit
  // and write routes strictly pinned to managed container names + prune endpoints.
  const allowGET =
    '(/v1\\.\\d+)?/(_ping|version|containers/json(\\?.*)?|containers/[a-zA-Z0-9_.-]+/(json|logs|stats)(\\?.*)?|events(\\?.*)?|system/df(\\?.*)?)';

  const allowPOST = `(/v1\\.\\d+)?/(containers/(${nameAlternation})/(restart|start|stop)(\\?.*)?|images/prune(\\?.*)?|build/prune(\\?.*)?)`;

  const composeCommandArgs = [
    '-loglevel=info',
    '-listenip=0.0.0.0',
    '-allowfrom=oberon',
    '-allowhealthcheck',
    `-allowGET=${allowGET}`,
    `-allowPOST=${allowPOST}`,
  ];

  return {
    version: 1,
    managedContainers,
    allowGET,
    allowPOST,
    composeCommandArgs,
  };
}
