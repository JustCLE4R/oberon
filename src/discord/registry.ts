import {
  PermissionFlagsBits,
  SlashCommandBuilder,
  type SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import { type EnabledIntegrations } from '../config/env.js';

export function buildSlashCommands(
  integrations: EnabledIntegrations,
): SlashCommandSubcommandsOnlyBuilder[] {
  const atlasCmd = new SlashCommandBuilder()
    .setName('atlas')
    .setDescription('Inspect Atlas monitor status, uptime, and incidents')
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Overall status and monitors grouped like the status page')
        .addStringOption((opt) =>
          opt.setName('group').setDescription('Optional monitor group').setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('monitor')
        .setDescription('Detailed view for one monitor with 24h sparkline')
        .addStringOption((opt) =>
          opt.setName('monitor').setDescription('Monitor ID or name').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('uptime')
        .setDescription('Uptime table sorted worst first')
        .addStringOption((opt) =>
          opt
            .setName('range')
            .setDescription('Uptime range')
            .addChoices(
              { name: '24h', value: '24h' },
              { name: '7d', value: '7d' },
              { name: '30d', value: '30d' },
              { name: '90d', value: '90d' },
            ),
        )
        .addStringOption((opt) =>
          opt.setName('group').setDescription('Optional monitor group').setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('incidents')
        .setDescription('Recent incidents from Atlas')
        .addIntegerOption((opt) =>
          opt.setName('days').setDescription('Days to look back (1–90)').setMinValue(1).setMaxValue(90),
        )
        .addStringOption((opt) =>
          opt.setName('monitor').setDescription('Optional monitor filter').setAutocomplete(true),
        ),
    );

  const appCmd = new SlashCommandBuilder()
    .setName('app')
    .setDescription('Inspect and control managed Docker apps')
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('List all managed apps with container and Atlas status'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('info')
        .setDescription('Safe container metadata for a managed app')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('logs')
        .setDescription('Fetch and redact recent container logs')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('container').setDescription('Container name (if multi-container)').setAutocomplete(true),
        )
        .addIntegerOption((opt) =>
          opt.setName('lines').setDescription('Lines to tail (10–500)').setMinValue(10).setMaxValue(500),
        )
        .addStringOption((opt) =>
          opt.setName('since').setDescription('Lookback window (e.g. 5m, 1h, 24h)'),
        )
        .addStringOption((opt) =>
          opt.setName('filter').setDescription('Case-insensitive plain text filter'),
        )
        .addBooleanOption((opt) =>
          opt.setName('errors_only').setDescription('Only show error/fatal lines'),
        )
        .addBooleanOption((opt) =>
          opt.setName('public').setDescription('Post publicly in channel (default: private)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('stats')
        .setDescription('CPU, memory, network, and block I/O stats')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Optional managed app').setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('restart')
        .setDescription('Restart a managed app in order with health verification')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('container').setDescription('Optional single container').setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Optional reason saved in audit log').setMaxLength(200),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('events')
        .setDescription('Recent Docker events for a managed app')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        )
        .addIntegerOption((opt) =>
          opt.setName('hours').setDescription('Hours to look back (1–168)').setMinValue(1).setMaxValue(168),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('stop')
        .setDescription('Stop a managed app (Owner only)')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        )
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Required reason for stopping').setRequired(true).setMaxLength(200),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start stopped containers for a managed app (Owner only)')
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Managed app').setRequired(true).setAutocomplete(true),
        ),
    );

  const hostCmd = new SlashCommandBuilder()
    .setName('host')
    .setDescription('Inspect host resources and Docker disk usage')
    .setDMPermission(false)
    .addSubcommand((sub) => sub.setName('overview').setDescription('Uptime, load, memory, temp, disk, Docker counts'))
    .addSubcommand((sub) => sub.setName('disk').setDescription('Disk usage of watched paths'))
    .addSubcommand((sub) =>
      sub
        .setName('top')
        .setDescription('Top containers by CPU or memory')
        .addStringOption((opt) =>
          opt
            .setName('by')
            .setDescription('Sort metric')
            .addChoices({ name: 'CPU', value: 'cpu' }, { name: 'Memory', value: 'memory' }),
        )
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Max containers (1–25)').setMinValue(1).setMaxValue(25),
        ),
    )
    .addSubcommand((sub) => sub.setName('docker').setDescription('Docker disk usage and reclaimable space'))
    .addSubcommand((sub) =>
      sub
        .setName('prune')
        .setDescription('Dry-run and prune unused images or build cache (Owner only)')
        .addStringOption((opt) =>
          opt
            .setName('what')
            .setDescription('What to prune')
            .setRequired(true)
            .addChoices(
              { name: 'Unused images', value: 'images' },
              { name: 'Build cache', value: 'build-cache' },
            ),
        ),
    );

  const oberonCmd = new SlashCommandBuilder()
    .setName('oberon')
    .setDescription('Oberon help, health, audit log, and safety controls')
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('help')
        .setDescription('List commands allowed at your level')
        .addStringOption((opt) => opt.setName('command').setDescription('Optional command (e.g. app.restart)')),
    )
    .addSubcommand((sub) => sub.setName('ping').setDescription('Gateway, round-trip, Atlas, and Docker proxy latency'))
    .addSubcommand((sub) => sub.setName('about').setDescription('Version, commit, uptime, and project links'))
    .addSubcommand((sub) =>
      sub
        .setName('audit')
        .setDescription('Inspect recent entries in the audit log')
        .addIntegerOption((opt) =>
          opt.setName('limit').setDescription('Number of entries (1–50)').setMinValue(1).setMaxValue(50),
        )
        .addUserOption((opt) => opt.setName('user').setDescription('Filter by user'))
        .addStringOption((opt) =>
          opt.setName('app').setDescription('Filter by app').setAutocomplete(true),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('permissions').setDescription('Show allowed guilds, channels, roles, owners, and levels'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('lockdown')
        .setDescription('Activate emergency kill switch blocking all mutations (Owner only)')
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Reason for lockdown').setRequired(true).setMaxLength(200),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('unlock').setDescription('Lift active lockdown after confirmation (Owner only)'),
    )
    .addSubcommand((sub) =>
      sub.setName('reload').setDescription('Reload and validate config/apps.yaml (Owner only)'),
    );

  const reportCmd = new SlashCommandBuilder()
    .setName('report')
    .setDescription('Server summary reports')
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('now')
        .setDescription('Generate a summary report on demand')
        .addStringOption((opt) =>
          opt
            .setName('period')
            .setDescription('Report window')
            .addChoices({ name: '24h', value: '24h' }, { name: '7d', value: '7d' }),
        ),
    );

  const commands: SlashCommandSubcommandsOnlyBuilder[] = [
    atlasCmd,
    appCmd,
    hostCmd,
    oberonCmd,
    reportCmd,
  ];

  if (integrations.jellyfin) {
    commands.push(
      new SlashCommandBuilder()
        .setName('media')
        .setDescription('Jellyfin media server controls')
        .setDMPermission(false)
        .addSubcommand((sub) => sub.setName('now-playing').setDescription('Active Jellyfin sessions'))
        .addSubcommand((sub) => sub.setName('latest').setDescription('Last 10 items added to Jellyfin'))
        .addSubcommand((sub) => sub.setName('scan').setDescription('Start a Jellyfin library scan')),
    );
  }

  if (integrations.arr) {
    commands.push(
      new SlashCommandBuilder()
        .setName('arr')
        .setDescription('Sonarr, Radarr, Prowlarr, and Bazarr status')
        .setDMPermission(false)
        .addSubcommand((sub) => sub.setName('queue').setDescription('Sonarr and Radarr download queue'))
        .addSubcommand((sub) => sub.setName('upcoming').setDescription('Releases due in the next 7 days'))
        .addSubcommand((sub) => sub.setName('health').setDescription('Health warnings across *arr services')),
    );
  }

  if (integrations.minecraft) {
    commands.push(
      new SlashCommandBuilder()
        .setName('mc')
        .setDescription('Minecraft server status')
        .setDMPermission(false)
        .addSubcommand((sub) => sub.setName('status').setDescription('Online state, players, version, and MOTD')),
    );
  }

  if (integrations.cloudflare) {
    commands.push(
      new SlashCommandBuilder()
        .setName('tunnel')
        .setDescription('Cloudflare Tunnel connector health')
        .setDMPermission(false)
        .addSubcommand((sub) => sub.setName('status').setDescription('Connector health and edge locations'))
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
    );
  }

  return commands;
}
