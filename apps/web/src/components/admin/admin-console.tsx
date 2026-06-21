import { type AdminPanel, type AdminRole, canOpenAdminConsole, visiblePanels } from '@novaflow/view-blocks';
import { useState } from 'react';

import { useSession } from '../../lib/runtime-context';
import { button, theme } from '../../theme';
import { CompliancePanel } from './compliance-panel';
import { IdentityPanel } from './identity-panel';
import { MembersPanel } from './members-panel';
import { PermissionPreviewPanel } from './permission-preview-panel';
import { SessionsPanel } from './sessions-panel';
import { TrustPanel } from './trust-panel';

const PANEL_LABEL: Record<AdminPanel, string> = {
  members: 'Members',
  sessions: 'Sessions',
  identity: 'Identity (SSO/SCIM)',
  trust: 'Trust & audit',
  permissions: 'Permission preview',
  compliance: 'Compliance',
};

/**
 * Admin Console shell (057 US7, FR-037/FR-041, Art. III/IX). Role-gated panels — client affordances are
 * advisory only; the server enforces every privileged action. A non-admin sees a denial notice instead
 * of any privileged panel (no blank screen, Art. IX).
 */
export function AdminConsole() {
  const role = (useSession((s) => s.auth?.role ?? 'guest') as AdminRole);
  const panels = visiblePanels(role);
  const [active, setActive] = useState<AdminPanel | null>(panels[0] ?? null);

  if (!canOpenAdminConsole(role)) {
    return (
      <div style={{ padding: 24, color: theme.text }}>
        <h2 style={{ fontSize: 18 }}>Admin Console</h2>
        <p role="alert" style={{ color: theme.muted, marginTop: 8 }}>
          You do not have access to the Admin Console. Administrative actions require an admin role.
        </p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', color: theme.text, minHeight: 400 }}>
      <nav aria-label="Admin panels" style={{ width: 200, borderRight: `1px solid ${theme.border}`, padding: 12 }}>
        <h2 style={{ fontSize: 16, marginBottom: 12 }}>Admin Console</h2>
        {panels.map((panel) => (
          <button
            key={panel}
            type="button"
            aria-current={active === panel}
            style={{ ...button, display: 'block', width: '100%', textAlign: 'left', marginBottom: 6, opacity: active === panel ? 1 : 0.7 }}
            onClick={() => setActive(panel)}
          >
            {PANEL_LABEL[panel]}
          </button>
        ))}
      </nav>
      <section style={{ flex: 1 }}>
        {active === 'members' && <MembersPanel />}
        {active === 'sessions' && <SessionsPanel />}
        {active === 'identity' && <IdentityPanel />}
        {active === 'trust' && <TrustPanel />}
        {active === 'permissions' && <PermissionPreviewPanel />}
        {active === 'compliance' && <CompliancePanel />}
      </section>
    </div>
  );
}
