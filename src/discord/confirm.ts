import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { type StateStore } from '../storage/state.js';

export interface ConfirmPromptOptions {
  action: string;
  commandKey: string;
  userId: string;
  message: string;
  confirmLabel: string;
  confirmStyle?: ButtonStyle;
  payload: Record<string, unknown>;
  ttlSeconds: number;
}

export async function sendConfirmationPrompt(
  interaction: ChatInputCommandInteraction,
  stateStore: StateStore,
  options: ConfirmPromptOptions,
): Promise<string> {
  const token = stateStore.createConfirmToken(
    options.userId,
    options.action,
    {
      ...options.payload,
      commandKey: options.commandKey,
    },
    options.ttlSeconds,
  );

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`confirm:${token}:yes`)
      .setLabel(options.confirmLabel)
      .setStyle(options.confirmStyle ?? ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`confirm:${token}:no`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary),
  );

  await interaction.reply({
    content: `${options.message}\n*(Expires in ${options.ttlSeconds}s)*`,
    components: [row],
    ephemeral: true,
  });

  return token;
}

export function parseConfirmCustomId(
  customId: string,
): { token: string; decision: 'yes' | 'no' } | null {
  const match = /^confirm:([a-f0-9]{16,64}):(yes|no)$/.exec(customId);
  if (!match) return null;
  return {
    token: match[1]!,
    decision: match[2] as 'yes' | 'no',
  };
}
