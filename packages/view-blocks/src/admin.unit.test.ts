import { describe, expect, it } from 'vitest';

import {
  buildAuditVerifyView,
  buildConnectionStatus,
  buildSessionRow,
  canOpenAdminConsole,
  canUsePanel,
  visiblePanels,
} from './admin';

describe('admin view-models (057 US7, Art. X)', () => {
  it('a non-admin sees no privileged panels and cannot open the console (affordances advisory only)', () => {
    expect(canOpenAdminConsole('member')).toBe(false);
    expect(canOpenAdminConsole('guest')).toBe(false);
    // A member only sees the permission-preview panel (member-gated), never identity/compliance.
    expect(visiblePanels('member')).toEqual(['permissions']);
    expect(canUsePanel('member', 'identity')).toBe(false);
    expect(canUsePanel('member', 'compliance')).toBe(false);
  });

  it('an org_admin sees identity/members/sessions/trust but NOT compliance (owner-only)', () => {
    expect(canOpenAdminConsole('org_admin')).toBe(true);
    const panels = visiblePanels('org_admin');
    expect(panels).toEqual(expect.arrayContaining(['members', 'sessions', 'identity', 'trust', 'permissions']));
    expect(panels).not.toContain('compliance');
  });

  it('an org_owner sees every panel including compliance (erasure/retention/holds)', () => {
    expect(visiblePanels('org_owner')).toContain('compliance');
  });

  it('a revoked or expired session is not active and not revocable', () => {
    const now = Date.UTC(2026, 5, 20);
    const live = buildSessionRow(
      { id: 's1', accountId: 'a', created: '', lastSeen: '', expires: new Date(now + 1000).toISOString(), revoked: false },
      now,
    );
    expect(live.active).toBe(true);
    expect(live.revocable).toBe(true);
    const revoked = buildSessionRow(
      { id: 's2', accountId: 'a', created: '', lastSeen: '', expires: new Date(now + 1000).toISOString(), revoked: true },
      now,
    );
    expect(revoked.active).toBe(false);
    expect(revoked.revocable).toBe(false);
    const expired = buildSessionRow(
      { id: 's3', accountId: 'a', created: '', lastSeen: '', expires: new Date(now - 1000).toISOString(), revoked: false },
      now,
    );
    expect(expired.active).toBe(false);
  });

  it('projects connection status + audit-verify summaries', () => {
    expect(buildConnectionStatus({ status: 'enabled', enforced: true, lastSync: null })).toEqual({
      enabled: true,
      enforced: true,
      lastSyncLabel: 'never',
    });
    expect(buildAuditVerifyView({ ok: true })).toEqual({ ok: true, label: 'Chain intact' });
    expect(buildAuditVerifyView({ ok: false, brokenAt: 7 })).toMatchObject({ ok: false, brokenAt: 7 });
  });
});
