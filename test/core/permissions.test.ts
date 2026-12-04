import { describe, expect, it } from 'vitest';
import {
  COMMAND_PERMISSIONS,
  type PermissionConfig,
  type PermissionLevel,
  checkAccess,
  levelMeets,
} from '../../src/core/permissions.js';

const config: PermissionConfig = {
  allowedGuildIds: ['111'],
  allowedChannelIds: ['222'],
  viewerRoleIds: ['role-viewer'],
  operatorRoleIds: ['role-operator'],
  ownerUserIds: ['user-owner'],
  readOnly: false,
};

const actors: Record<PermissionLevel, { userId: string; roleIds: string[] }> = {
  viewer: { userId: 'u-v', roleIds: ['role-viewer'] },
  operator: { userId: 'u-o', roleIds: ['role-operator'] },
  owner: { userId: 'user-owner', roleIds: ['role-random'] },
};

describe('permissions', () => {
  it('enforces every command across every permission level', () => {
    const levels: PermissionLevel[] = ['viewer', 'operator', 'owner'];
    for (const [cmdKey, spec] of Object.entries(COMMAND_PERMISSIONS)) {
      for (const lvl of levels) {
        const res = checkAccess(
          cmdKey,
          { ...actors[lvl], guildId: '111', channelId: '222' },
          config,
          { locked: false },
        );
        expect(res.allowed).toBe(levelMeets(lvl, spec.level));
      }
    }
  });

  it('with no operator roles, only owners pass operator commands', () => {
    const ownersOnly: PermissionConfig = { ...config, operatorRoleIds: [] };
    const where = { guildId: '111', channelId: '222' };
    expect(checkAccess('app.restart', { ...actors.operator, ...where }, ownersOnly, { locked: false }).allowed).toBe(false);
    expect(checkAccess('app.restart', { ...actors.owner, ...where }, ownersOnly, { locked: false }).allowed).toBe(true);
  });

  it('refuses DMs, unauthorized guilds, and non-ops channels for non-owners while allowing owners in any channel', () => {
    const dmRes = checkAccess(
      'atlas.status',
      { ...actors.owner, guildId: null, channelId: null },
      config,
      { locked: false },
    );
    expect(dmRes).toMatchObject({ allowed: false, code: 'DM_FORBIDDEN' });

    const badGuild = checkAccess(
      'atlas.status',
      { ...actors.owner, guildId: '999', channelId: '222' },
      config,
      { locked: false },
    );
    expect(badGuild).toMatchObject({ allowed: false, code: 'GUILD_FORBIDDEN' });

    const opWrongChan = checkAccess(
      'app.logs',
      { ...actors.operator, guildId: '111', channelId: '999' },
      config,
      { locked: false },
    );
    expect(opWrongChan).toMatchObject({ allowed: false, code: 'CHANNEL_FORBIDDEN' });

    const ownerWrongChan = checkAccess(
      'oberon.permissions',
      { ...actors.owner, guildId: '111', channelId: '999' },
      config,
      { locked: false },
    );
    expect(ownerWrongChan).toEqual({ allowed: true, level: 'owner' });
  });

  it('grants viewer access to everyone in allowed channels when VIEWER_ROLE_IDS is empty', () => {
    const openViewerCfg: PermissionConfig = { ...config, viewerRoleIds: [] };
    const res = checkAccess(
      'atlas.status',
      { userId: 'stranger', roleIds: [], guildId: '111', channelId: '222' },
      openViewerCfg,
      { locked: false },
    );
    expect(res).toEqual({ allowed: true, level: 'viewer' });
  });

  it('grants Owner only by user ID, never by role', () => {
    const adminWithRoles = {
      userId: 'not-owner',
      roleIds: ['role-viewer', 'role-operator', 'admin-role'],
      guildId: '111',
      channelId: '222',
    };
    const res = checkAccess('app.stop', adminWithRoles, config, { locked: false });
    expect(res).toMatchObject({ allowed: false, code: 'INSUFFICIENT_LEVEL' });
  });

  it('blocks mutating actions during lockdown and READ_ONLY=true while keeping reads and unlock working', () => {
    const locked = { locked: true, reason: 'incident', lockedByTag: 'dimas' };
    expect(
      checkAccess(
        'app.restart',
        { ...actors.operator, guildId: '111', channelId: '222' },
        config,
        locked,
      ),
    ).toMatchObject({ allowed: false, code: 'LOCKED_DOWN' });

    expect(
      checkAccess(
        'app.logs',
        { ...actors.operator, guildId: '111', channelId: '222' },
        config,
        locked,
      ),
    ).toEqual({ allowed: true, level: 'operator' });

    expect(
      checkAccess(
        'oberon.unlock',
        { ...actors.owner, guildId: '111', channelId: '222' },
        config,
        locked,
      ),
    ).toEqual({ allowed: true, level: 'owner' });

    const roConfig: PermissionConfig = { ...config, readOnly: true };
    expect(
      checkAccess(
        'app.restart',
        { ...actors.owner, guildId: '111', channelId: '222' },
        roConfig,
        { locked: false },
      ),
    ).toMatchObject({ allowed: false, code: 'READ_ONLY' });
  });
});
