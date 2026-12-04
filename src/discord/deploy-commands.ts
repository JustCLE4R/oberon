import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { getEnabledIntegrations, loadEnv } from '../config/env.js';
import { buildSlashCommands } from './registry.js';

async function main(): Promise<void> {
  const env = loadEnv();
  if (!env.DISCORD_CLIENT_ID) {
    console.error('DISCORD_CLIENT_ID is required to deploy slash commands.');
    process.exit(1);
  }

  const integrations = getEnabledIntegrations(env);
  const commands = buildSlashCommands(integrations).map((c) => c.toJSON());
  const rest = new REST({ version: '10' }).setToken(env.DISCORD_TOKEN);

  for (const guildId of env.ALLOWED_GUILD_IDS) {
    console.log(`Registering ${commands.length} commands to guild ${guildId}...`);
    await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, guildId), {
      body: commands,
    });
    console.log(`Registered commands for guild ${guildId}.`);
  }
}

main().catch((err) => {
  console.error('Failed to deploy commands:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
