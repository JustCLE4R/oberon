import { Client, Events, GatewayIntentBits } from 'discord.js';
import { type Logger } from 'pino';

export function createDiscordClient(): Client {
  return new Client({
    intents: [GatewayIntentBits.Guilds],
  });
}

export async function enforceAllowedGuilds(
  client: Client,
  allowedGuildIds: string[],
  logger: Logger,
): Promise<void> {
  const allowed = new Set(allowedGuildIds);
  for (const [guildId, guild] of client.guilds.cache) {
    if (!allowed.has(guildId)) {
      logger.warn({ guildId, guildName: guild.name }, 'Leaving unauthorized guild');
      await guild.leave().catch((err: unknown) => {
        logger.error({ err, guildId }, 'Failed to leave unauthorized guild');
      });
    }
  }
}

export function attachGuildGuard(
  client: Client,
  getAllowedGuildIds: () => string[],
  logger: Logger,
): void {
  client.on(Events.GuildCreate, (guild) => {
    const allowed = new Set(getAllowedGuildIds());
    if (!allowed.has(guild.id)) {
      logger.warn({ guildId: guild.id, guildName: guild.name }, 'Joined unauthorized guild; leaving');
      void guild.leave().catch((err: unknown) => {
        logger.error({ err, guildId: guild.id }, 'Failed to leave unauthorized guild');
      });
    }
  });
}
