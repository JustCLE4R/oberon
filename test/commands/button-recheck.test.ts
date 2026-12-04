import { type ButtonInteraction } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasClient } from '../../src/atlas/client.js';
import { type OberonContext } from '../../src/commands/context.js';
import { parseAppsConfig } from '../../src/config/apps.js';
import { parseEnv } from '../../src/config/env.js';
import { InFlightTracker, UserRateLimiter } from '../../src/core/ratelimit.js';
import { Redactor } from '../../src/core/redact.js';
import { AuditLogger } from '../../src/discord/audit-poster.js';
import { PaginationStore } from '../../src/discord/pagination.js';
import { InteractionRouter } from '../../src/discord/router.js';
import { DockerProxyClient } from '../../src/docker/client.js';
import { createLogger } from '../../src/logger.js';
import { AuditStore } from '../../src/storage/audit.js';
import { OberonDatabase } from '../../src/storage/db.js';
import { StateStore } from '../../src/storage/state.js';

describe('InteractionRouter button re-check and confirm safety', () => {
  const dbs: OberonDatabase[] = [];

  afterEach(() => {
    for (const d of dbs.splice(0)) d.close();
  });

  function createRouter() {
    const env = parseEnv({
      DISCORD_TOKEN: 'test-token',
      ALLOWED_GUILD_IDS: '111111111111111111',
      ALLOWED_CHANNEL_IDS: '222222222222222222',
      OPERATOR_ROLE_IDS: '333333333333333333',
      OWNER_USER_IDS: '444444444444444444',
    });
    const appsConfig = parseAppsConfig(`
apps:
  - id: rhea
    name: Rhea
    containers: [tools-backend]
`);
    const db = new OberonDatabase(':memory:');
    dbs.push(db);
    const auditStore = new AuditStore(db.db);
    const stateStore = new StateStore(db.db);
    const logger = createLogger('silent');

    const ctx: OberonContext = {
      startedAtMs: Date.now(),
      getEnv: () => env,
      getAppsConfig: () => appsConfig,
      setAppsConfig: () => {},
      logger,
      redactor: new Redactor(),
      auditStore,
      auditLogger: new AuditLogger(auditStore, () => env, null, logger),
      stateStore,
      docker: new DockerProxyClient('http://docker.local:2375'),
      atlas: new AtlasClient('http://atlas.local:3000'),
      rateLimiter: new UserRateLimiter(),
      inFlight: new InFlightTracker(),
      pagination: new PaginationStore(),
      client: {} as OberonContext['client'],
      integrations: { jellyfin: null, arr: null, minecraft: null, cloudflare: null },
    };

    const router = new InteractionRouter(ctx);
    return { router, ctx };
  }

  function makeButtonInteraction(
    customId: string,
    userId: string,
    roleIds: string[],
  ): {
    interaction: ButtonInteraction;
    replies: string[];
    updates: string[];
  } {
    const replies: string[] = [];
    const updates: string[] = [];
    const interaction = {
      customId,
      guildId: '111111111111111111',
      channelId: '222222222222222222',
      user: { id: userId, tag: `user-${userId}` },
      member: { roles: roleIds },
      isAutocomplete: () => false,
      isChatInputCommand: () => false,
      isButton: () => true,
      reply: vi.fn(async (arg: { content?: string }) => {
        if (arg.content) replies.push(arg.content);
      }),
      update: vi.fn(async (arg: { content?: string }) => {
        if (arg.content) updates.push(arg.content);
      }),
    } as unknown as ButtonInteraction;
    return { interaction, replies, updates };
  }

  it('re-checks permission and lockdown when a confirmation button is pressed, and ignores reused/expired buttons', async () => {
    const { router, ctx } = createRouter();
    let handlerCalled = 0;
    router.registerConfirmAction('app.restart', async (_ctx, interaction) => {
      handlerCalled += 1;
      await interaction.update({ content: 'executed', components: [] });
    });

    // 1. User lost Operator role before pressing Restart
    const tok1 = ctx.stateStore.createConfirmToken(
      '999999999999999999',
      'app.restart',
      { commandKey: 'app.restart', appId: 'rhea' },
      60,
    );
    const lostRole = makeButtonInteraction(`confirm:${tok1}:yes`, '999999999999999999', []);
    await router.handleInteraction(lostRole.interaction);
    expect(handlerCalled).toBe(0);
    expect(lostRole.updates[0]).toContain('requires **operator**');

    // 2. Reusing the same button does nothing
    const reuse = makeButtonInteraction(
      `confirm:${tok1}:yes`,
      '999999999999999999',
      ['333333333333333333'],
    );
    await router.handleInteraction(reuse.interaction);
    expect(handlerCalled).toBe(0);
    expect(reuse.replies[0]).toContain('already used');

    // 3. Lockdown activated after prompt was sent blocks button press
    const tok2 = ctx.stateStore.createConfirmToken(
      '999999999999999999',
      'app.restart',
      { commandKey: 'app.restart', appId: 'rhea' },
      60,
    );
    ctx.stateStore.setLockdown({ locked: true, reason: 'incident', lockedByTag: 'owner' });
    const lockedBtn = makeButtonInteraction(
      `confirm:${tok2}:yes`,
      '999999999999999999',
      ['333333333333333333'],
    );
    await router.handleInteraction(lockedBtn.interaction);
    expect(handlerCalled).toBe(0);
    expect(lockedBtn.updates[0]).toContain('locked down');

    // 4. Valid operator press when unlocked executes once
    ctx.stateStore.setLockdown({ locked: false });
    const tok3 = ctx.stateStore.createConfirmToken(
      '999999999999999999',
      'app.restart',
      { commandKey: 'app.restart', appId: 'rhea' },
      60,
    );
    const validBtn = makeButtonInteraction(
      `confirm:${tok3}:yes`,
      '999999999999999999',
      ['333333333333333333'],
    );
    await router.handleInteraction(validBtn.interaction);
    expect(handlerCalled).toBe(1);
    expect(validBtn.updates[0]).toBe('executed');
  });
});
