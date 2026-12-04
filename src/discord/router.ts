import {
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  GuildMember,
  type Interaction,
} from 'discord.js';
import { type OberonContext } from '../commands/context.js';
import { type PermissionConfig, checkAccess } from '../core/permissions.js';
import { parseConfirmCustomId } from './confirm.js';
import { buildErrorEmbed } from './embeds.js';
import { parsePageCustomId } from './pagination.js';

export type CommandHandler = (
  ctx: OberonContext,
  interaction: ChatInputCommandInteraction,
) => Promise<void>;

export type AutocompleteHandler = (
  ctx: OberonContext,
  interaction: AutocompleteInteraction,
) => Promise<void>;

export type ConfirmHandler = (
  ctx: OberonContext,
  interaction: ButtonInteraction,
  payload: Record<string, unknown>,
) => Promise<void>;

export interface CommandModule {
  name: string;
  execute: CommandHandler;
  autocomplete?: AutocompleteHandler;
}

export function extractRoleIds(interaction: Interaction): string[] {
  const member = interaction.member;
  if (!member) return [];
  if (member instanceof GuildMember) {
    return [...member.roles.cache.keys()];
  }
  return Array.isArray(member.roles) ? member.roles : [];
}

export function toPermissionConfig(ctx: OberonContext): PermissionConfig {
  const env = ctx.getEnv();
  return {
    allowedGuildIds: env.ALLOWED_GUILD_IDS,
    allowedChannelIds: env.ALLOWED_CHANNEL_IDS,
    viewerRoleIds: env.VIEWER_ROLE_IDS,
    operatorRoleIds: env.OPERATOR_ROLE_IDS,
    ownerUserIds: env.OWNER_USER_IDS,
    readOnly: env.READ_ONLY,
  };
}

export class InteractionRouter {
  private readonly commands = new Map<string, CommandModule>();
  private readonly confirmHandlers = new Map<string, ConfirmHandler>();

  constructor(private readonly ctx: OberonContext) {}

  public registerCommand(mod: CommandModule): void {
    this.commands.set(mod.name, mod);
  }

  public registerConfirmAction(action: string, handler: ConfirmHandler): void {
    this.confirmHandlers.set(action, handler);
  }

  public async handleInteraction(interaction: Interaction): Promise<void> {
    if (interaction.isAutocomplete()) {
      const mod = this.commands.get(interaction.commandName);
      if (mod?.autocomplete) {
        try {
          await mod.autocomplete(this.ctx, interaction);
        } catch (err) {
          this.ctx.logger.debug({ err, command: interaction.commandName }, 'Autocomplete failed');
        }
      }
      return;
    }

    if (interaction.isChatInputCommand()) {
      await this.handleSlashCommand(interaction);
      return;
    }

    if (interaction.isButton()) {
      await this.handleButton(interaction);
    }
  }

  private async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const startMs = Date.now();
    const subcommand = interaction.options.getSubcommand(false);
    const commandKey = subcommand ? `${interaction.commandName}.${subcommand}` : interaction.commandName;

    // Rate limit per user
    const rate = this.ctx.rateLimiter.checkAndRecord(interaction.user.id);
    if (!rate.allowed) {
      await interaction.reply({
        content: `Slow down — try again in ${rate.retryAfterSeconds}s.`,
        ephemeral: true,
      });
      return;
    }

    const actor = {
      userId: interaction.user.id,
      roleIds: extractRoleIds(interaction),
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    };
    const lockdown = this.ctx.stateStore.getLockdown();
    const access = checkAccess(commandKey, actor, toPermissionConfig(this.ctx), lockdown);

    if (!access.allowed) {
      this.ctx.auditLogger.record({
        userId: interaction.user.id,
        userTag: interaction.user.tag,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        command: commandKey,
        result: 'refused',
        durationMs: Date.now() - startMs,
        detail: access.code,
      });
      await interaction.reply({
        embeds: [buildErrorEmbed(access.reason)],
        ephemeral: true,
      });
      return;
    }

    const mod = this.commands.get(interaction.commandName);
    if (!mod) {
      await interaction.reply({
        embeds: [buildErrorEmbed('Command is not registered.')],
        ephemeral: true,
      });
      return;
    }

    try {
      await mod.execute(this.ctx, interaction);
    } catch (err) {
      this.ctx.logger.error({ err, commandKey, userId: interaction.user.id }, 'Command execution failed');
      const friendly = 'Something went wrong while running that command.';
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ embeds: [buildErrorEmbed(friendly)] }).catch(() => {});
      } else {
        await interaction.reply({ embeds: [buildErrorEmbed(friendly)], ephemeral: true }).catch(() => {});
      }
    }
  }

  private async handleButton(interaction: ButtonInteraction): Promise<void> {
    const pageData = parsePageCustomId(interaction.customId);
    if (pageData) {
      const session = this.ctx.pagination.getSession(pageData.sessionId);
      if (session) {
        const access = checkAccess(
          session.commandKey,
          {
            userId: interaction.user.id,
            roleIds: extractRoleIds(interaction),
            guildId: interaction.guildId,
            channelId: interaction.channelId,
          },
          toPermissionConfig(this.ctx),
          this.ctx.stateStore.getLockdown(),
        );
        if (!access.allowed) {
          await interaction.reply({ embeds: [buildErrorEmbed(access.reason)], ephemeral: true });
          return;
        }
      }
      await this.ctx.pagination.handleButton(interaction, pageData.sessionId, pageData.page);
      return;
    }

    const confirmData = parseConfirmCustomId(interaction.customId);
    if (!confirmData) return;

    const consumed = this.ctx.stateStore.consumeConfirmToken(
      confirmData.token,
      Date.now(),
      interaction.user.id,
    );
    if (!consumed.ok) {
      const msg =
        consumed.reason === 'WRONG_USER'
          ? 'Only the person who started this action can confirm or cancel it.'
          : consumed.reason === 'EXPIRED'
            ? 'This confirmation has expired.'
            : consumed.reason === 'ALREADY_USED'
              ? 'This confirmation was already used.'
              : 'Confirmation not found.';
      await interaction.reply({ content: msg, ephemeral: true });
      return;
    }

    const { record } = consumed;

    if (confirmData.decision === 'no') {
      await interaction.update({ content: 'Cancelled.', components: [] });
      return;
    }

    const commandKey = String(record.payload.commandKey ?? '');
    const access = checkAccess(
      commandKey,
      {
        userId: interaction.user.id,
        roleIds: extractRoleIds(interaction),
        guildId: interaction.guildId,
        channelId: interaction.channelId,
      },
      toPermissionConfig(this.ctx),
      this.ctx.stateStore.getLockdown(),
    );

    if (!access.allowed) {
      this.ctx.auditLogger.record({
        userId: interaction.user.id,
        userTag: interaction.user.tag,
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        command: commandKey,
        result: 'refused',
        durationMs: 0,
        detail: `${access.code} (button re-check)`,
      });
      await interaction.update({
        content: `❌ ${access.reason}`,
        components: [],
      });
      return;
    }

    const handler = this.confirmHandlers.get(record.action);
    if (!handler) {
      await interaction.update({ content: 'Action handler unavailable.', components: [] });
      return;
    }

    try {
      await handler(this.ctx, interaction, record.payload);
    } catch (err) {
      this.ctx.logger.error({ err, action: record.action }, 'Confirm button handler failed');
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content: '❌ Action failed unexpectedly.', ephemeral: true }).catch(() => {});
      } else {
        await interaction.update({ content: '❌ Action failed unexpectedly.', components: [] }).catch(() => {});
      }
    }
  }
}
